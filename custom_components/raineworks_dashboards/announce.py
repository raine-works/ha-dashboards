"""Announcements: `raineworks_dashboards.announce`.

Speaks a message (or plays a voice clip) on the house's speakers (Music
Assistant, each speaker asked for, grouped or not) and the TVs that are on
(Raineworks TV), in the house's voice. Speakers that are idle and on their own
hear it in sync: they're grouped for a moment and play it as ordinary group
playback (`sync_plan`), since an announcement plays on each speaker by itself.
Quiet hours (the House options' quiet start and end, and while bedtime is on)
keep automated ones silent; a person's own (the intercom, the
wall panel timer) pass `quiet_hours: false`. In a holiday's days its sound is the
chime, spliced in front of the speech by Chime TTS when it's installed (else the
speech is Home Assistant's own text-to-speech URL, with Music Assistant's chime).
"""

from __future__ import annotations

import asyncio
from datetime import datetime, time
import logging
from pathlib import Path
import random
from typing import Any

from homeassistant.components.media_player import MediaPlayerEntityFeature
from homeassistant.core import (
    Event,
    EventStateChangedData,
    HomeAssistant,
    ServiceCall,
    State,
    SupportsResponse,
    callback,
)
from homeassistant.helpers import config_validation as cv, entity_registry as er
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.network import NoURLAvailableError, get_url
from homeassistant.util import dt as dt_util
import voluptuous as vol

from .const import CONF_BEDTIME_ENTITY, CONF_BEDTIME_ROOMS, CONF_HOUSE, DOMAIN
from .holidays import HOLIDAY_SOUNDS, active_holiday

_LOGGER = logging.getLogger(__name__)

SOUNDS = Path(__file__).parent / "sounds"
SOUND_NAME = r"^[a-z0-9-]+$"
DEFAULT_QUIET_START = time(22, 0)
DEFAULT_QUIET_END = time(7, 0)
NOT_THERE = ("unavailable", "unknown")
# How long the speakers get to report a group, to start, and to finish a synced message
SYNC_JOIN_TIMEOUT = 8.0
SYNC_START_TIMEOUT = 10.0
SYNC_PLAY_TIMEOUT = 120.0

ANNOUNCE_SCHEMA = vol.Schema(
    {
        # What to say, or a clip to play (a recorded voice message)
        vol.Exclusive("message", "what"): cv.string,
        vol.Exclusive("url", "what"): vol.Url(),
        vol.Optional("speakers", default=[]): vol.Any(
            vol.All(cv.ensure_list, [cv.string]), None
        ),
        vol.Optional("volume", default=75): vol.All(
            vol.Coerce(int), vol.Range(min=0, max=100)
        ),
        vol.Optional("chime", default=True): cv.boolean,
        vol.Optional("holiday_chime", default=True): cv.boolean,
        vol.Optional("chime_sound", default=""): vol.Any(
            None, "", vol.Match(SOUND_NAME)
        ),
        vol.Optional("quiet_hours", default=True): cv.boolean,
        # Every TV that's on, none, or these TVs (when they're on)
        vol.Optional("tvs", default=True): vol.Any(
            cv.boolean, vol.All(cv.ensure_list, [cv.entity_id])
        ),
        vol.Optional("sync", default=True): cv.boolean,
        vol.Optional("wait", default=True): cv.boolean,
        vol.Optional("cache", default=False): cv.boolean,
    }
)
SERVICE_SCHEMA = vol.All(ANNOUNCE_SCHEMA, cv.has_at_least_one_key("message", "url"))


def in_quiet_hours(now: time, start: time, end: time) -> bool:
    """Whether `now` is in quiet hours from `start` to `end` (across midnight too)."""
    return start <= now < end if start <= end else now >= start or now < end


def _time(value: Any, default: time) -> time:
    try:
        return time.fromisoformat(str(value)) if value else default
    except ValueError:
        return default


def chime_path(
    sound: str | None, holiday_chime: bool, today: datetime, sounds: Path | None = None
) -> str | None:
    """The chime spliced in front of the speech: the sound asked for, else the
    holiday's (one of its clips), else none (Music Assistant's own)."""
    sounds = sounds or SOUNDS
    if sound and (sounds / f"{sound}.mp3").is_file():
        return str(sounds / f"{sound}.mp3")
    clips = HOLIDAY_SOUNDS.get(active_holiday(today.date()) or "", ())
    if holiday_chime and clips:
        clip = sounds / f"{random.choice(clips)}.mp3"
        if clip.is_file():
            return str(clip)
    return None


def resolve_speakers(hass: HomeAssistant, given: list[str]) -> list[str]:
    """Speakers by entity id or by name (Music Assistant players, any case)."""
    players = [
        s
        for s in hass.states.async_all("media_player")
        if "mass_player_type" in s.attributes
    ]
    found: list[str] = []
    for item in given:
        name = item.strip()
        ids = (
            [name]
            if name.startswith("media_player.")
            else [p.entity_id for p in players if p.name.lower() == name.lower()]
        )
        found += [i for i in ids if i not in found]
    return found


def available_speakers(hass: HomeAssistant, speakers: list[str]) -> list[str]:
    """Every speaker asked for, once each, the unavailable left out.

    A speaker following a group gets the announcement itself: Music Assistant
    plays an announcement on the player it's sent to, and a native one (a Sonos
    audio clip) on that speaker alone, so sending it once to a group's leader
    left the rest of the group silent. Members of one group play it one after
    another (Music Assistant takes the group's lock for each).
    """
    found: list[str] = []
    for speaker in speakers:
        state = hass.states.get(speaker)
        if state is None or state.state in NOT_THERE or speaker in found:
            continue
        found.append(speaker)
    return found


def tvs_on(hass: HomeAssistant, only: list[str] | None = None) -> list[str]:
    """Raineworks TV's TVs that are on: all of them, or those of `only`."""
    registry = er.async_get(hass)
    return sorted(
        entry.entity_id
        for entry in registry.entities.values()
        if entry.platform == "googletv"
        and entry.domain == "media_player"
        and (only is None or entry.entity_id in only)
        and (state := hass.states.get(entry.entity_id))
        and state.state not in ("off", *NOT_THERE)
    )


def _members(state: State | None) -> list[str]:
    members = state.attributes.get("group_members") if state else None
    return [str(m) for m in members] if isinstance(members, list) else []


def _loaded(state: State) -> bool:
    """Whether the speaker has something loaded (a paused or finished track)."""
    return bool(
        state.attributes.get("media_content_id") or state.attributes.get("media_title")
    )


def sync_plan(hass: HomeAssistant, speakers: list[str]) -> tuple[str, list[str]] | None:
    """The speakers that hear a message in sync: (the group's leader, the rest).

    An announcement plays on each speaker by itself (a Sonos audio clip), so
    several drift apart; ordinary playback on a group is in sync. Only speakers
    that can group, aren't playing, and aren't in a group already take part:
    grouping one that's playing would stop its music. The leader has nothing
    loaded, so the message plays from an empty queue that's cleared after, and
    nobody's track is lost. None when fewer than two qualify, or none is empty.
    """
    ready: list[State] = []
    for speaker in speakers:
        state = hass.states.get(speaker)
        if (
            state is None
            or state.state in ("playing", "buffering", *NOT_THERE)
            or len(_members(state)) > 1
            or not int(state.attributes.get("supported_features") or 0)
            & MediaPlayerEntityFeature.GROUPING
        ):
            continue
        ready.append(state)
    leader = next((s for s in ready if not _loaded(s)), None)
    if len(ready) < 2 or leader is None:
        return None
    return leader.entity_id, [s.entity_id for s in ready if s is not leader]


class Announcer:
    """The house's settings, read at each announcement (options can change)."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        # One synced message at a time: two would fight over the same temporary group
        self.sync_lock = asyncio.Lock()

    @property
    def options(self) -> dict[str, Any]:
        entries = self.hass.config_entries.async_loaded_entries(DOMAIN)
        return dict(entries[0].options) if entries else {}

    @property
    def house(self) -> dict[str, Any]:
        return dict(self.options.get(CONF_HOUSE) or {})

    def bedtime(self) -> bool:
        options = self.options
        entity = options.get(CONF_BEDTIME_ENTITY) or (
            "switch.home_bedtime" if options.get(CONF_BEDTIME_ROOMS) else None
        )
        return bool(entity and (s := self.hass.states.get(entity)) and s.state == "on")

    def quiet(self, now: datetime) -> bool:
        house = self.house
        start = _time(house.get("quiet_start"), DEFAULT_QUIET_START)
        end = _time(house.get("quiet_end"), DEFAULT_QUIET_END)
        return in_quiet_hours(now.time(), start, end) or self.bedtime()

    def default_speakers(self) -> list[str]:
        house = self.house
        return list(house.get("announce_speakers") or []) or (
            [house["announce_speaker"]] if house.get("announce_speaker") else []
        )

    def voice(self) -> tuple[str | None, dict[str, Any]]:
        voice = self.house.get("tts") or {}
        engine = voice.get("engine") or next(
            iter(sorted(self.hass.states.async_entity_ids("tts"))), None
        )
        return engine, ({"voice": voice["voice"]} if voice.get("voice") else {})

    async def speech_url(
        self, message: str, chime: str | None, cache: bool
    ) -> str | None:
        """An absolute URL the speakers can fetch."""
        engine, options = self.voice()
        if engine is None:
            return None
        if self.hass.services.has_service("chime_tts", "say_url"):
            data: dict[str, Any] = {
                "message": message,
                "tts_platform": engine,
                "cache": cache,
                "chime_path": chime or "",
            }
            if options:
                data["options"] = options
            try:
                response = await self.hass.services.async_call(
                    "chime_tts", "say_url", data, blocking=True, return_response=True
                )
                if response and response.get("url"):
                    return str(response["url"])
            except Exception:  # Fall back to Home Assistant's own speech
                _LOGGER.warning("Chime TTS failed; plain text-to-speech", exc_info=True)
        # Loaded only to speak (Home Assistant's own text-to-speech)
        from homeassistant.components import media_source, tts  # noqa: PLC0415

        media_id = tts.generate_media_source_id(
            self.hass, message, engine=engine, options=options or None, cache=cache
        )
        resolved = await media_source.async_resolve_media(self.hass, media_id, None)
        if resolved.url.startswith("http"):
            return resolved.url
        try:
            return get_url(self.hass, prefer_external=True) + resolved.url
        except NoURLAvailableError:
            return None

    async def until(self, entity_ids: list[str], done: Any, timeout: float) -> bool:
        """Wait until `done()` holds (checked on each of the entities' changes)."""
        if done():
            return True
        ready = asyncio.Event()

        @callback
        def changed(_event: Event[EventStateChangedData]) -> None:
            if done():
                ready.set()

        unsubscribe = async_track_state_change_event(self.hass, entity_ids, changed)
        try:
            async with asyncio.timeout(timeout):
                await ready.wait()
            return True
        except TimeoutError:
            return False
        finally:
            unsubscribe()

    async def play_synced(
        self, leader: str, followers: list[str], url: str, volume: int
    ) -> bool:
        """Group the speakers, play `url` on the group at `volume`, then put each
        speaker's volume back and split the group. False when the group never
        formed (the caller announces on them one by one instead)."""
        hass = self.hass
        group = [leader, *followers]
        volumes = {
            speaker: state.attributes.get("volume_level")
            for speaker in group
            if (state := hass.states.get(speaker))
        }

        async def call(service: str, entity: str | list[str], **data: Any) -> None:
            await hass.services.async_call(
                "media_player", service, {"entity_id": entity, **data}, blocking=True
            )

        def grouped() -> bool:
            return all(set(group) <= set(_members(hass.states.get(s))) for s in group)

        def state_of() -> str | None:
            state = hass.states.get(leader)
            return state.state if state else None

        async with self.sync_lock:
            try:
                await call("join", leader, group_members=followers)
                if not await self.until(group, grouped, SYNC_JOIN_TIMEOUT):
                    _LOGGER.warning("%s never reported its group; not synced", leader)
                    return False
                await asyncio.gather(
                    *(call("volume_set", s, volume_level=volume / 100) for s in group)
                )
                await call(
                    "play_media",
                    leader,
                    media_content_id=url,
                    media_content_type="music",
                    enqueue="replace",
                )
                if await self.until(
                    [leader], lambda: state_of() == "playing", SYNC_START_TIMEOUT
                ):
                    await self.until(
                        [leader], lambda: state_of() != "playing", SYNC_PLAY_TIMEOUT
                    )
                return True
            finally:
                await self.restore(leader, followers, volumes)

    async def restore(
        self, leader: str, followers: list[str], volumes: dict[str, Any]
    ) -> None:
        """After a synced message: the message out of the leader's queue, each
        speaker's own volume back, and the group split. Each step on its own:
        one failing never leaves the speakers grouped."""
        hass = self.hass
        steps: list[tuple[str, dict[str, Any]]] = [
            ("media_stop", {"entity_id": leader}),
            ("clear_playlist", {"entity_id": leader}),
            *(
                ("volume_set", {"entity_id": s, "volume_level": v})
                for s, v in volumes.items()
                if isinstance(v, (int, float))
            ),
            *(("unjoin", {"entity_id": s}) for s in followers),
        ]
        for service, payload in steps:
            try:
                await hass.services.async_call(
                    "media_player", service, payload, blocking=True
                )
            except Exception:  # The rest still runs
                _LOGGER.warning("media_player.%s failed", service, exc_info=True)

    async def announce(self, data: dict[str, Any]) -> dict[str, Any]:
        now = dt_util.now()
        if data["quiet_hours"] and self.quiet(now):
            return {"skipped": "quiet_hours"}
        wanted = data["tvs"]
        # No speakers: the house's, unless it's for named TVs alone
        given = data["speakers"] or (
            [] if isinstance(wanted, list) else self.default_speakers()
        )
        speakers = available_speakers(self.hass, resolve_speakers(self.hass, given))
        tvs = (
            tvs_on(self.hass, wanted)
            if isinstance(wanted, list)
            else tvs_on(self.hass)
            if wanted
            else []
        )
        if not speakers and not tvs:
            return {"skipped": "no_speakers"}
        if data.get("url"):
            # A voice clip: Music Assistant's chime before it, when asked for
            chime = None
            url = data["url"]
        else:
            chime = (
                chime_path(data.get("chime_sound"), data["holiday_chime"], now)
                if data["chime"]
                else None
            )
            url = await self.speech_url(data["message"], chime, data["cache"])
            if url is None:
                return {"skipped": "no_speech"}
        plan = sync_plan(self.hass, speakers) if data["sync"] else None
        synced = [plan[0], *plan[1]] if plan else []
        alone = [s for s in speakers if s not in synced]

        async def call(domain: str, service: str, payload: dict[str, Any]) -> None:
            try:
                await self.hass.services.async_call(
                    domain, service, payload, blocking=True
                )
            except Exception:  # One kind failing never stops the other
                _LOGGER.warning("%s.%s failed", domain, service, exc_info=True)

        async def announce_on(entity_ids: list[str]) -> None:
            await call(
                "music_assistant",
                "play_announcement",
                {
                    "entity_id": entity_ids,
                    "url": url,
                    "announce_volume": data["volume"],
                    # The holiday's sound is in the file already
                    "use_pre_announce": data["chime"] and chime is None,
                },
            )

        async def sync() -> None:
            if plan is None:
                return
            try:
                played = await self.play_synced(*plan, url, data["volume"])
            except Exception:
                _LOGGER.warning("Synced message failed", exc_info=True)
                played = False
            if not played:
                synced.clear()
                await announce_on([plan[0], *plan[1]])

        await asyncio.gather(
            *([sync()] if plan else []),
            *([announce_on(alone)] if alone else []),
            *(
                [
                    call(
                        "media_player",
                        "play_media",
                        {
                            "entity_id": tvs,
                            "media_content_type": "music",
                            "media_content_id": url,
                            "announce": True,
                        },
                    )
                ]
                if tvs
                else []
            ),
        )
        return {
            "speakers": speakers,
            "synced": synced,
            "tvs": tvs,
            "chime": Path(chime).stem if chime else None,
        }


@callback
def async_register_announce(hass: HomeAssistant) -> None:
    """The announce action."""
    announcer = Announcer(hass)

    async def announce(call: ServiceCall) -> dict[str, Any]:
        data = dict(call.data)
        if not data["wait"]:
            # In the background: a voice assistant answers while the speakers talk
            hass.async_create_background_task(
                announcer.announce(data), "raineworks_dashboards announce"
            )
            return {"started": True}
        return await announcer.announce(data)

    hass.services.async_register(
        DOMAIN,
        "announce",
        announce,
        schema=SERVICE_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
