"""Announcements: `raineworks_dashboards.announce`.

Speaks a message (or plays a voice clip) on the house's speakers (Music
Assistant, each speaker asked for, grouped or not) and the TVs that are on
(Raineworks TV), in the house's voice. Speakers that are idle and on their own
hear it in sync: they're grouped for a moment and play it as ordinary group
playback (`sync_plan`), since an announcement plays on each speaker by itself.
Quiet hours (the House options' quiet start and end, and while bedtime is on)
keep automated ones silent; a person's own (the intercom, the
wall panel timer) pass `quiet_hours: false`. The speech is Home Assistant's own
text-to-speech; the chime plays before it: in a holiday's days its sound, else
Music Assistant's own (a synced message and the TVs queue the integration's
plain chime instead, sounds.py).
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
from .sounds import CHIME, SOUNDS, sound_url

_LOGGER = logging.getLogger(__name__)

SOUND_NAME = r"^[a-z0-9-]+$"
DEFAULT_QUIET_START = time(22, 0)
DEFAULT_QUIET_END = time(7, 0)
NOT_THERE = ("unavailable", "unknown")
# How long the speakers get to report a group, to start, and to finish a synced message
SYNC_JOIN_TIMEOUT = 8.0
SYNC_START_TIMEOUT = 10.0
SYNC_PLAY_TIMEOUT = 120.0
# How long the leader must stay stopped to count as done (not between two items)
SYNC_SETTLE = 1.5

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


def chime_sound(
    sound: str | None, holiday_chime: bool, today: datetime, sounds: Path | None = None
) -> str | None:
    """The sound played before the speech, a file in `sounds/`: the one asked
    for, else the holiday's (one of its clips), else None (the usual chime)."""
    sounds = sounds or SOUNDS
    if sound and (sounds / f"{sound}.mp3").is_file():
        return f"{sound}.mp3"
    clips = HOLIDAY_SOUNDS.get(active_holiday(today.date()) or "", ())
    if holiday_chime and clips:
        clip = f"{random.choice(clips)}.mp3"
        if (sounds / clip).is_file():
            return clip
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

    async def speech_url(self, message: str, cache: bool) -> str | None:
        """An absolute URL the speakers can fetch: the message in the house's
        voice (Home Assistant's own text-to-speech)."""
        engine, options = self.voice()
        if engine is None:
            return None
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
        self, leader: str, followers: list[str], urls: list[str], volume: int
    ) -> bool:
        """Group the speakers, play `urls` (the chime, then the message) one
        after another on the group at `volume`, then put each speaker's volume
        back and split the group. False when the group never formed (the caller
        announces on them one by one instead)."""
        hass = self.hass
        group = [leader, *followers]
        volumes = {
            speaker: state.attributes.get("volume_level")
            for speaker in group
            if (state := hass.states.get(speaker))
        }
        # The group plays the leader's queue: with repeat on, the chime and the
        # message would loop until someone stops the speaker
        lead = hass.states.get(leader)
        repeat = lead.attributes.get("repeat") if lead else None
        if not (
            lead
            and int(lead.attributes.get("supported_features") or 0)
            & MediaPlayerEntityFeature.REPEAT_SET
            and isinstance(repeat, str)
            and repeat != "off"
        ):
            repeat = None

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
                if repeat:
                    await call("repeat_set", leader, repeat="off")
                await asyncio.gather(
                    *(call("volume_set", s, volume_level=volume / 100) for s in group)
                )
                # The leader's queue is empty (sync_plan): all of it in one call.
                # Added after the chime started, a recording lost the race: Music
                # Assistant reads a WAV before queueing it, and the chime had ended
                await hass.services.async_call(
                    "music_assistant",
                    "play_media",
                    {"entity_id": leader, "media_id": urls, "enqueue": "replace"},
                    blocking=True,
                )
                if await self.until(
                    [leader], lambda: state_of() == "playing", SYNC_START_TIMEOUT
                ):
                    await self.finished(leader, state_of)
                return True
            finally:
                await self.restore(leader, followers, volumes, repeat)

    async def finished(self, leader: str, state_of: Any) -> None:
        """Wait until the leader stops and stays stopped (a moment's stop between
        the chime and the message isn't the end), SYNC_PLAY_TIMEOUT at most."""
        try:
            async with asyncio.timeout(SYNC_PLAY_TIMEOUT):
                while True:
                    await self.until(
                        [leader], lambda: state_of() != "playing", SYNC_PLAY_TIMEOUT
                    )
                    await asyncio.sleep(SYNC_SETTLE)
                    if state_of() != "playing":
                        return
        except TimeoutError:
            _LOGGER.warning("%s was still playing the message; stopped", leader)

    async def restore(
        self,
        leader: str,
        followers: list[str],
        volumes: dict[str, Any],
        repeat: str | None = None,
    ) -> None:
        """After a synced message: the message out of the leader's queue, its
        repeat back (if it was turned off), each speaker's own volume back, and
        the group split. Each step on its own: one failing never leaves the
        speakers grouped."""
        hass = self.hass
        steps: list[tuple[str, dict[str, Any]]] = [
            ("media_stop", {"entity_id": leader}),
            ("clear_playlist", {"entity_id": leader}),
            *(
                [("repeat_set", {"entity_id": leader, "repeat": repeat})]
                if repeat
                else []
            ),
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
            # A voice clip (a recording)
            url = data["url"]
        else:
            url = await self.speech_url(data["message"], data["cache"])
            if url is None:
                return {"skipped": "no_speech"}
        # The chime: the holiday's sound (or the one asked for), else the usual
        sound = (
            chime_sound(data.get("chime_sound"), data["holiday_chime"], now)
            if data["chime"]
            else None
        )
        # The same chime everywhere: the holiday's sound, else ours (Music
        # Assistant's own can't be played as a track, as synced speakers need)
        chime_link = sound_url(self.hass, sound or CHIME) if data["chime"] else None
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
                    "use_pre_announce": data["chime"],
                    # Ours in place of Music Assistant's chime
                    **({"pre_announce_url": chime_link} if chime_link else {}),
                },
            )

        async def sync() -> None:
            if plan is None:
                return
            try:
                urls = [chime_link, url] if chime_link else [url]
                played = await self.play_synced(*plan, urls, data["volume"])
            except Exception:
                _LOGGER.warning("Synced message failed", exc_info=True)
                played = False
            if not played:
                synced.clear()
                await announce_on([plan[0], *plan[1]])

        async def on_tvs() -> None:
            # Raineworks TV plays announcements one after another: the chime first
            for link in [chime_link, url] if chime_link else [url]:
                await call(
                    "media_player",
                    "play_media",
                    {
                        "entity_id": tvs,
                        "media_content_type": "music",
                        "media_content_id": link,
                        "announce": True,
                    },
                )

        await asyncio.gather(
            *([sync()] if plan else []),
            *([announce_on(alone)] if alone else []),
            *([on_tvs()] if tvs else []),
        )
        return {
            "speakers": speakers,
            "synced": synced,
            "tvs": tvs,
            "chime": Path(sound).stem if sound else None,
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
