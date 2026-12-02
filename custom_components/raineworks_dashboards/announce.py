"""Announcements: `raineworks_dashboards.announce`.

Speaks a message (or plays a voice clip) on the house's speakers (any media
player) and the TVs that are on (Raineworks TV), in the house's voice. The
chime and the message are joined into one file (`message_audio`), so every
speaker plays one thing and no queue can run out between them.

Only the speakers asked for hear it: the speakers of one group (Music
Assistant's, Sonos's) asked for together are a unit, any other a unit of one
(`group_units`). A whole group asked for, idle with nothing in its leader's
queue, plays it as the group itself, in sync on its shared clock, with no
grouping first (`play_group`); every other unit, and the TVs, get Home
Assistant's `play_media` with `announce` (its music lowers and comes back by
itself). Every unit gets ready (volumes set, repeat
off) and then all of them start at the same moment, so separate speakers are as
close together as separate players can be.

Only players that announce (`MEDIA_ANNOUNCE`: Music Assistant, Sonos, Cast,
ESPHome, Raineworks TV) are spoken on; any other is left out and named in the
answer (`unsupported`).

Quiet hours (the House options' quiet start and end, and while bedtime is on)
keep automated ones silent; a person's own (the intercom, the wall panel
timer) pass `quiet_hours: false`. The speech is Home Assistant's own
text-to-speech; the chime is the holiday's sound in a holiday's days, else the
integration's (sounds.py).
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime, time
import ipaddress
import logging
from pathlib import Path
import random
from typing import Any
from urllib.parse import urlparse
import uuid

from homeassistant.components.http import auth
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
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv, entity_registry as er
from homeassistant.helpers.aiohttp_client import async_get_clientsession
from homeassistant.helpers.event import async_track_state_change_event
from homeassistant.helpers.network import NoURLAvailableError, get_url
from homeassistant.util import dt as dt_util
import voluptuous as vol

from . import speech
from .chimes import chime_path, house_chime
from .clips import CLIP_NAME, CLIPS_URL, SIGNED_FOR, clips_dir
from .const import CONF_BEDTIME_ENTITY, CONF_BEDTIME_ROOMS, CONF_HOUSE, DOMAIN
from .holidays import HOLIDAY_SOUNDS, active_holiday
from .sounds import SOUNDS, chime_wav
from .switch import home_bedtime_entity

_LOGGER = logging.getLogger(__name__)

SOUND_NAME = r"^[a-z0-9-]+\Z"
# An announcement's text (characters): the daily brief read out is a few thousand
MAX_MESSAGE = 5000
# An announcement's length, at most (seconds): a clip longer is cut
MAX_ANNOUNCEMENT_SECONDS = 600
# Messages joined at once (text-to-speech and ffmpeg each): more wait their turn
JOINS_AT_ONCE = 2
DEFAULT_QUIET_START = time(22, 0)
DEFAULT_QUIET_END = time(7, 0)
NOT_THERE = ("unavailable", "unknown")
# How long a group gets to start, and to finish, the message
SYNC_START_TIMEOUT = 20.0
SYNC_PLAY_TIMEOUT = 120.0
# How long a unit may take to get ready (volumes, repeat): one slower plays late
# rather than holding up every other
READY_TIMEOUT = 5.0
# The most a message of unknown length may play (its file couldn't be measured)
UNKNOWN_LENGTH_LIMIT = 900.0
# How long the leader must stay stopped to count as done (not between two items)
SYNC_SETTLE = 1.5
# Past the message's length, how long a speaker may take to finish it
PLAY_MARGIN = 15.0
# A clip fetched from elsewhere to join to the chime, at most
MAX_FETCH_BYTES = 20 * 1024 * 1024
FETCH_TIMEOUT = 20.0
# What a clip's extension may tell ffmpeg it is: audio only, never a playlist
AUDIO_EXTENSIONS = frozenset({"mp3", "wav", "m4a", "aac", "ogg", "oga", "opus", "flac"})

ANNOUNCE_SCHEMA = vol.Schema(
    {
        # What to say, or a clip to play (a recorded voice message)
        vol.Exclusive("message", "what"): vol.All(
            cv.string,
            str.strip,
            vol.Length(min=1, msg="Nothing to say"),
            vol.Length(max=MAX_MESSAGE, msg="Too long to announce"),
        ),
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
    """Speakers by entity id or by name (any media player, any case). Where two
    share a name, Music Assistant's (it wraps the other) is the one."""
    players = sorted(
        hass.states.async_all("media_player"),
        key=lambda s: "mass_player_type" not in s.attributes,
    )
    found: list[str] = []
    for item in given:
        name = item.strip()
        if name.startswith("media_player."):
            ids = [name]
        else:
            named = [p.entity_id for p in players if p.name.lower() == name.lower()]
            ids = named[:1]
        found += [i for i in ids if i not in found]
    return found


def available_speakers(hass: HomeAssistant, speakers: list[str]) -> list[str]:
    """Every speaker asked for, once each, the unavailable left out.

    A speaker following a group gets the announcement itself: an announcement
    plays on the player it's sent to (a Sonos audio clip on that speaker
    alone), so sending it once to a group's leader left the rest silent.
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


def _origin(url: str) -> tuple[str, str, int] | None:
    """A URL's origin (scheme, host, port: the scheme's own when it names none),
    for http and https only."""
    try:
        parsed = urlparse(url)
        port = parsed.port
    except ValueError:
        return None
    scheme = parsed.scheme.lower()
    host = (parsed.hostname or "").lower()
    if scheme not in ("http", "https") or not host:
        return None
    return scheme, host, port or (443 if scheme == "https" else 80)


def tv_entities(hass: HomeAssistant) -> list[str]:
    """Raineworks TV's TVs (on or not)."""
    return [
        entry.entity_id
        for entry in er.async_get(hass).entities.values()
        if entry.platform == "googletv" and entry.domain == "media_player"
    ]


def _members(state: State | None) -> list[str]:
    members = state.attributes.get("group_members") if state else None
    return [str(m) for m in members] if isinstance(members, list) else []


def _loaded(state: State) -> bool:
    """Whether the speaker has something loaded (a paused or finished track)."""
    return bool(
        state.attributes.get("media_content_id") or state.attributes.get("media_title")
    )


def _features(state: State | None) -> int:
    return int(state.attributes.get("supported_features") or 0) if state else 0


def announces(state: State | None) -> bool:
    """Whether the player plays an announcement over its music itself
    (`play_media` with `announce`), lowering it and bringing it back."""
    return bool(_features(state) & MediaPlayerEntityFeature.MEDIA_ANNOUNCE)


def _group(hass: HomeAssistant, speaker: str) -> list[str]:
    """The speaker's group as it is (its leader first, then every member that's
    there), or the speaker alone when it's in none."""
    members = _members(hass.states.get(speaker))
    if len(members) < 2 or speaker not in members:
        return [speaker]
    return [
        m
        for m in members
        if (state := hass.states.get(m)) and state.state not in NOT_THERE
    ]


def group_units(hass: HomeAssistant, speakers: list[str]) -> list[list[str]]:
    """The speakers asked for as units: those of one group together (in the
    group's order, its leader first), once each; a speaker on its own is a unit
    of one. Only the speakers asked for: a group's other members stay out of it
    (an announcement plays on the speaker it's sent to alone)."""
    asked = set(speakers)
    units: list[list[str]] = []
    seen: set[str] = set()
    for speaker in speakers:
        if speaker in seen:
            continue
        unit = [m for m in _group(hass, speaker) if m in asked and m not in seen] or [
            speaker
        ]
        seen.update(unit)
        units.append(unit)
    return units


def plays_as_group(hass: HomeAssistant, unit: list[str]) -> bool:
    """Whether a unit plays the message as the group itself: every speaker of
    the group was asked for (played on the leader, the whole group hears it),
    and the group is idle with nothing in its leader's queue (playing it there
    would replace a queue someone means to come back to). Any other unit gets an
    announcement on each of its speakers, their music lowered and brought back."""
    if len(unit) < 2 or unit != _group(hass, unit[0]):
        return False
    lead = hass.states.get(unit[0])
    return (
        lead is not None
        and lead.state not in ("playing", "buffering", *NOT_THERE)
        and not _loaded(lead)
    )


class Announcer:
    """The house's settings, read at each announcement (options can change)."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        # One message at a time on a group (by its leader): a second waits for the
        # first to be done, rather than both setting its volumes and queue
        self.group_locks: dict[str, asyncio.Lock] = {}
        # A few messages made at once: many (a loop in an automation) wait their
        # turn rather than each starting text-to-speech and ffmpeg
        self.joins = asyncio.Semaphore(JOINS_AT_ONCE)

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
            home_bedtime_entity(self.hass) if options.get(CONF_BEDTIME_ROOMS) else None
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
        voice (Home Assistant's own text-to-speech). None when there's no voice
        or it can't be made."""
        engine, options = self.voice()
        if engine is None:
            return None
        # Loaded only to speak (Home Assistant's own text-to-speech)
        from homeassistant.components import media_source, tts  # noqa: PLC0415

        try:
            media_id = tts.generate_media_source_id(
                self.hass, message, engine=engine, options=options or None, cache=cache
            )
            resolved = await media_source.async_resolve_media(self.hass, media_id, None)
        except HomeAssistantError as err:
            _LOGGER.warning("The message's speech failed: %s", err)
            return None
        if resolved.url.startswith("http"):
            return resolved.url
        try:
            return get_url(self.hass, prefer_external=True) + resolved.url
        except NoURLAvailableError:
            return None

    def chime(self, data: dict[str, Any], now: datetime) -> Path | None:
        """The chime's file: the one asked for (an uploaded chime or one of the
        integration's sounds), else the holiday's, else the house's uploaded
        chime; None for the integration's own (or no chime at all)."""
        if not data["chime"]:
            return None
        asked = chime_path(self.hass, data.get("chime_sound"))
        if asked:
            return asked
        sound = chime_sound(data.get("chime_sound"), data["holiday_chime"], now)
        if sound:
            return SOUNDS / sound
        return house_chime(self.hass, self.options)

    async def _speech_audio(self, message: str, cache: bool) -> tuple[str, bytes]:
        """The message in the house's voice (extension, bytes)."""
        engine, options = self.voice()
        if engine is None:
            raise HomeAssistantError("No text-to-speech engine")
        from homeassistant.components import tts  # noqa: PLC0415

        media_id = tts.generate_media_source_id(
            self.hass, message, engine=engine, options=options or None, cache=cache
        )
        async with asyncio.timeout(speech.SEGMENT_TIMEOUT):
            return await tts.async_get_media_source_audio(self.hass, media_id)

    def _own_origins(self) -> set[tuple[str, str, int]]:
        """Home Assistant's own origins (scheme, host, port), from its internal
        and external URLs: only those exact ones skip the public-host check,
        never another port on the same machine (an add-on, a router's page)."""
        origins: set[tuple[str, str, int]] = set()
        for prefer_external in (False, True):
            try:
                base = get_url(self.hass, prefer_external=prefer_external)
            except NoURLAvailableError:
                continue
            if origin := _origin(base):
                origins.add(origin)
        return origins

    async def _public(self, host: str) -> bool:
        """Whether every address `host` names is a public one: a clip is never
        fetched from this network (a device, a router, Home Assistant's
        neighbours) unless it's Home Assistant itself."""
        try:
            infos = await self.hass.loop.getaddrinfo(host, None)
        except OSError:
            return False
        addresses = {info[4][0] for info in infos}
        return bool(addresses) and all(
            ipaddress.ip_address(a.split("%", 1)[0]).is_global for a in addresses
        )

    async def _clip_audio(self, url: str) -> tuple[str, bytes]:
        """A clip's audio (extension, bytes): one of ours read from its folder,
        anyone else's fetched (http or https, from a public host or Home
        Assistant's own, no redirects, MAX_FETCH_BYTES at most). Raises
        HomeAssistantError for anything else."""
        parsed = urlparse(url)
        path = parsed.path
        ext = Path(path).suffix.lstrip(".").lower()
        # Only audio: the extension is what ffmpeg is told the input is
        ext = ext if ext in AUDIO_EXTENSIONS else "mp3"
        name = path.rsplit("/", 1)[-1]
        folder = (
            clips_dir(self.hass)
            if path == f"{CLIPS_URL}/{name}" and CLIP_NAME.match(name)
            else speech.speech_dir(self.hass)
            if path == f"{speech.URL_PATH}/{name}" and speech.RECORDING.match(name)
            else None
        )
        if folder is not None:
            return ext, await self.hass.async_add_executor_job(
                (folder / name).read_bytes
            )
        origin = _origin(url)
        if origin is None:
            raise HomeAssistantError("A clip's URL must be http or https")
        if origin not in self._own_origins() and not await self._public(origin[1]):
            raise HomeAssistantError("A clip is only fetched from a public host")
        session = async_get_clientsession(self.hass)
        chunks: list[bytes] = []
        size = 0
        async with (
            asyncio.timeout(FETCH_TIMEOUT),
            session.get(url, allow_redirects=False) as response,
        ):
            response.raise_for_status()
            if response.status != 200:
                raise HomeAssistantError(f"The clip answered {response.status}")
            declared = response.headers.get("Content-Length", "")
            if declared.isdigit() and int(declared) > MAX_FETCH_BYTES:
                raise HomeAssistantError("The clip is too long to join to the chime")
            # The whole body, chunk by chunk: read(n) returns only what has arrived
            async for chunk in response.content.iter_chunked(64 * 1024):
                size += len(chunk)
                if size > MAX_FETCH_BYTES:
                    raise HomeAssistantError(
                        "The clip is too long to join to the chime"
                    )
                chunks.append(chunk)
        return ext, b"".join(chunks)

    async def message_audio(
        self, data: dict[str, Any], sound: Path | None
    ) -> tuple[str, float | None] | None:
        """The chime and the message as one file (`_message_audio`), a few at
        once (JOINS_AT_ONCE): more wait their turn."""
        async with self.joins:
            return await self._message_audio(data, sound)

    async def _message_audio(
        self, data: dict[str, Any], sound: Path | None
    ) -> tuple[str, float | None] | None:
        """The chime (`sound`'s file, else the integration's own) and the
        message as one file in the clips folder: its name and length. None when
        it can't be made (no ffmpeg, the speech failed, a clip that can't be
        fetched); the caller plays the message alone."""
        try:
            said = (
                await self._clip_audio(data["url"])
                if data.get("url")
                else await self._speech_audio(data["message"], data["cache"])
            )
            parts = [said]
            if data["chime"]:
                parts.insert(
                    0,
                    (
                        sound.suffix.lstrip(".") or "mp3",
                        await self.hass.async_add_executor_job(sound.read_bytes),
                    )
                    if sound
                    else ("wav", chime_wav()),
                )
            name = f"{uuid.uuid4().hex}.mp3"
            duration = await speech.join(
                speech.ffmpeg_binary(self.hass),
                parts,
                clips_dir(self.hass) / name,
                "Announcement",
                "",
                MAX_ANNOUNCEMENT_SECONDS,
            )
        except (HomeAssistantError, OSError, TimeoutError, ValueError) as err:
            _LOGGER.warning("Couldn't join the chime and the message: %s", err)
            return None
        except Exception:  # aiohttp's errors, ffmpeg's absence
            _LOGGER.warning("Couldn't join the chime and the message", exc_info=True)
            return None
        return name, duration

    def clip_link(self, name: str) -> str | None:
        """A joined message's absolute URL, signed now: each use gets a fresh
        signature, so one that waited its turn hasn't expired."""
        path = auth.async_sign_path(self.hass, f"{CLIPS_URL}/{name}", SIGNED_FOR)
        try:
            return get_url(self.hass, prefer_external=True) + path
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

    async def play_group(
        self,
        unit: list[str],
        link: Callable[[], str | None],
        volume: int,
        limit: float,
        start: asyncio.Barrier,
    ) -> bool:
        """Play the message (`link()`: the chime and the message, one file) on a
        group as it is, at `volume`: its members' volumes set and the leader's
        repeat off, then, with every other unit (`start`), played on the
        leader; after, each one's volume and the repeat back, the message out of
        the leader's queue. The group stays the group. False when it never
        started (the caller announces on its speakers instead)."""
        leader = unit[0]
        lock = self.group_locks.setdefault(leader, asyncio.Lock())
        # Another message on this group already: announcements now, rather than
        # holding up every other speaker (and the TVs) until it's done
        if lock.locked():
            await start.wait()
            return False
        async with lock:
            # Still idle with nothing queued now that it's this message's turn:
            # music started meanwhile would be replaced, then cleared
            if not plays_as_group(self.hass, unit):
                await start.wait()
                return False
            return await self._play_group(unit, link, volume, limit, start)

    async def _play_group(
        self,
        unit: list[str],
        link: Callable[[], str | None],
        volume: int,
        limit: float,
        start: asyncio.Barrier,
    ) -> bool:
        hass = self.hass
        leader = unit[0]

        async def call(service: str, entity: str, **data: Any) -> None:
            await hass.services.async_call(
                "media_player", service, {"entity_id": entity, **data}, blocking=True
            )

        async def set_volume(speaker: str) -> None:
            try:
                await call("volume_set", speaker, volume_level=volume / 100)
            except Exception:  # A speaker at its own volume still plays in sync
                _LOGGER.warning("%s kept its own volume", speaker, exc_info=True)

        def state_of() -> str | None:
            state = hass.states.get(leader)
            return state.state if state else None

        volumes = {
            speaker: state.attributes.get("volume_level")
            for speaker in unit
            if (state := hass.states.get(speaker))
            and _features(state) & MediaPlayerEntityFeature.VOLUME_SET
        }
        # The group plays the leader's queue: with repeat on, the chime and the
        # message would loop until someone stops the speaker
        lead = hass.states.get(leader)
        repeat = lead.attributes.get("repeat") if lead else None
        if not (
            lead
            and _features(lead) & MediaPlayerEntityFeature.REPEAT_SET
            and isinstance(repeat, str)
            and repeat != "off"
        ):
            repeat = None
        try:
            try:
                async with asyncio.timeout(READY_TIMEOUT):
                    if repeat:
                        await call("repeat_set", leader, repeat="off")
                    await asyncio.gather(*(set_volume(s) for s in volumes))
            except TimeoutError:
                _LOGGER.warning("%s's group was slow to get ready", leader)
            finally:
                await start.wait()
            url = link()
            if url is None:
                return False
            # Nothing in its queue (plays_as_group): the message replaces nothing
            await call(
                "play_media", leader, media_content_id=url, media_content_type="music"
            )
            if not await self.until(
                [leader], lambda: state_of() == "playing", SYNC_START_TIMEOUT
            ):
                _LOGGER.warning("%s never started the message", leader)
                return False
            await self.finished(leader, state_of, limit)
            return True
        finally:
            await self.restore(leader, volumes, repeat)

    async def finished(
        self, leader: str, state_of: Any, limit: float = SYNC_PLAY_TIMEOUT
    ) -> None:
        """Wait until the player stops and stays stopped (a moment's stop while
        it loads, or buffering, isn't the end), `limit` seconds at most."""

        def stopped() -> bool:
            return state_of() not in ("playing", "buffering")

        try:
            async with asyncio.timeout(limit):
                while True:
                    await self.until([leader], stopped, limit)
                    await asyncio.sleep(SYNC_SETTLE)
                    if stopped():
                        return
        except TimeoutError:
            _LOGGER.warning("%s was still playing the message; stopped", leader)

    async def restore(
        self,
        leader: str,
        volumes: dict[str, Any],
        repeat: str | None = None,
    ) -> None:
        """After a group's message: the message out of the leader's queue, its
        repeat back (if it was turned off), each speaker's own volume back. Each
        step on its own: one failing never stops the rest."""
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
        ]
        for service, payload in steps:
            try:
                await hass.services.async_call(
                    "media_player", service, payload, blocking=True
                )
            except Exception:  # The rest still runs
                _LOGGER.warning("media_player.%s failed", service, exc_info=True)

    def plan(self, data: dict[str, Any], now: datetime) -> Delivery | dict[str, Any]:
        """Who hears it: a Delivery, or why nobody does ({"skipped": …}). Quick
        and without waiting, so a caller that doesn't wait still learns it."""
        if data["quiet_hours"] and self.quiet(now):
            return {"skipped": "quiet_hours"}
        wanted = data["tvs"]
        # No speakers: the house's, unless it's for named TVs alone
        given = data["speakers"] or (
            [] if isinstance(wanted, list) else self.default_speakers()
        )
        asked = available_speakers(self.hass, resolve_speakers(self.hass, given))
        # A TV named as a speaker is one of the TVs (it would hear it twice)
        named_tvs = [s for s in asked if s in set(tv_entities(self.hass))]
        speakers = [s for s in asked if s not in named_tvs]
        unsupported = [s for s in speakers if not announces(self.hass.states.get(s))]
        speakers = [s for s in speakers if s not in unsupported]
        tvs = (
            tvs_on(self.hass, [*wanted, *named_tvs])
            if isinstance(wanted, list)
            else tvs_on(self.hass)
            if wanted
            else tvs_on(self.hass, named_tvs)
            if named_tvs
            else []
        )
        if unsupported:
            _LOGGER.warning(
                "Can't announce on %s: they don't play announcements",
                ", ".join(unsupported),
            )
        if not speakers and not tvs:
            return {"skipped": "no_speakers", "unsupported": unsupported}
        return Delivery(speakers=speakers, tvs=tvs, unsupported=unsupported)

    async def announce(self, data: dict[str, Any]) -> dict[str, Any]:
        """Plan it, then play it; the answer names who heard it."""
        now = dt_util.now()
        planned = self.plan(data, now)
        if isinstance(planned, dict):
            return planned
        return await self.deliver(data, planned, now)

    async def deliver(
        self, data: dict[str, Any], planned: Delivery, now: datetime
    ) -> dict[str, Any]:
        """Play the message as planned: on each idle group as the group, as an
        announcement on every other speaker and the TVs, all at once."""
        speakers, tvs = planned.speakers, planned.tvs
        sound = self.chime(data, now)
        # The chime and the message, one file; the message alone if that fails
        made = await self.message_audio(data, sound)
        if made is not None:
            name, length = made

            def link() -> str | None:
                return self.clip_link(name)

        else:
            length = None
            fallback = data.get("url") or await self.speech_url(
                data["message"], data["cache"]
            )
            if fallback is None:
                return {"skipped": "no_speech", "unsupported": planned.unsupported}

            def link() -> str | None:
                return fallback

        limit = length + PLAY_MARGIN if length else UNKNOWN_LENGTH_LIMIT
        volume = data["volume"]
        units = group_units(self.hass, speakers)
        speakers = [s for unit in units for s in unit]
        groups = [u for u in units if data["sync"] and plays_as_group(self.hass, u)]
        synced = [s for u in groups for s in u]
        # The rest, each with an announcement of its own (only those that can)
        alone = [
            s
            for s in speakers
            if s not in synced and announces(self.hass.states.get(s))
        ]
        # All of them start together: each group once it's ready, the
        # announcements and the TVs at the same moment
        start = asyncio.Barrier(len(groups) + 1)

        async def call(domain: str, service: str, payload: dict[str, Any]) -> None:
            try:
                await self.hass.services.async_call(
                    domain, service, payload, blocking=True
                )
            except Exception:  # One kind failing never stops the other
                _LOGGER.warning("%s.%s failed", domain, service, exc_info=True)

        def announcement(entity_ids: list[str], url: str) -> dict[str, Any]:
            # The message's volume (Music Assistant's field, then Sonos's), and no
            # chime of Music Assistant's own: ours is in the file
            return {
                "entity_id": entity_ids,
                "media_content_id": url,
                "media_content_type": "music",
                "announce": True,
                "extra": {
                    "announce_volume": volume,
                    "volume": volume,
                    "use_pre_announce": False,
                },
            }

        async def group(unit: list[str]) -> None:
            try:
                played = await self.play_group(unit, link, volume, limit, start)
            except Exception:
                _LOGGER.warning("The group's message failed", exc_info=True)
                played = False
            if not played:
                for speaker in unit:
                    if speaker in synced:
                        synced.remove(speaker)
                late = [s for s in unit if announces(self.hass.states.get(s))]
                if late and (url := link()):
                    await call("media_player", "play_media", announcement(late, url))

        async def together() -> None:
            # Once every group is ready: the announcements and the TVs at once
            await start.wait()
            url = link()
            if url is None:
                return
            await asyncio.gather(
                *(
                    [call("media_player", "play_media", announcement(alone, url))]
                    if alone
                    else []
                ),
                # Over what's on, at the TV's own volume (never louder than it's set)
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

        await asyncio.gather(*(group(u) for u in groups), together())
        return {
            "speakers": speakers,
            "synced": synced,
            "tvs": tvs,
            "unsupported": planned.unsupported,
            "chime": sound.stem if sound else None,
        }


@dataclass
class Delivery:
    """Who hears a message: the speakers that announce, the TVs that are on,
    and the speakers asked for that can't announce (left out)."""

    speakers: list[str]
    tvs: list[str]
    unsupported: list[str] = field(default_factory=list)


@callback
def async_register_announce(hass: HomeAssistant) -> None:
    """The announce action."""
    announcer = hass.data[f"{DOMAIN}_announcer"] = Announcer(hass)

    async def announce(call: ServiceCall) -> dict[str, Any]:
        data = dict(call.data)
        if data["wait"]:
            return await announcer.announce(data)
        # Who hears it, now; the playing in the background, so a voice assistant
        # answers while the speakers talk
        now = dt_util.now()
        planned = announcer.plan(data, now)
        if isinstance(planned, dict):
            return planned
        hass.async_create_background_task(
            announcer.deliver(data, planned, now), "raineworks_dashboards announce"
        )
        return {
            "started": True,
            "speakers": planned.speakers,
            "tvs": planned.tvs,
            "unsupported": planned.unsupported,
        }

    hass.services.async_register(
        DOMAIN,
        "announce",
        announce,
        schema=SERVICE_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
