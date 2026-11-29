"""Speech recorded to a file: `raineworks_dashboards.record_speech`.

A long text (the daily brief, a day's scripture) spoken in the house's voice
into one MP3 the speakers can play later, so playing it never has to wait for
text-to-speech. A text-to-speech engine can take longer than a request may wait
on a long text, so it's spoken in segments of whole sentences (SEGMENT_MAX
characters at most) and joined with ffmpeg, a short pause between, tagged with
a title and artist (the music player shows them instead of the file name).

The file is kept in /config/raineworks_dashboards/speech (outside /config/www)
and served by the integration at /api/raineworks_dashboards/speech/<file>
without a login, since the speakers fetch it without a token (Home Assistant's
/local exists only when /config/www did at startup); its name ends in a hash of
what was said keyed with the house's own secret (Recorder.secret), so it can't
be worked out from the text. Asked again for the same text the same
day, it answers with the file it made; `keep_latest` removes the older files of
the same name.
"""

from __future__ import annotations

import asyncio
from datetime import date
import hashlib
import hmac
from http import HTTPStatus
import json
import logging
from pathlib import Path
import re
import secrets
import shutil
import tempfile
from typing import Any

from aiohttp import web
from homeassistant.components.http import HomeAssistantView
from homeassistant.core import HomeAssistant, ServiceCall, SupportsResponse, callback
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import config_validation as cv
from homeassistant.helpers.network import NoURLAvailableError, get_url
from homeassistant.helpers.storage import Store
from homeassistant.util import dt as dt_util
import voluptuous as vol

from .const import DOMAIN

_LOGGER = logging.getLogger(__name__)

SEGMENT_MAX = 450
# A segment's speech; one retry after it
SEGMENT_TIMEOUT = 120.0
JOIN_TIMEOUT = 120.0
PAUSE_SECONDS = 0.35
# \Z, not $: $ also matches before a final newline ("daily-brief\n")
NAME = r"^[a-z0-9-]{1,40}\Z"
URL_PATH = f"/api/{DOMAIN}/speech"
# Any recording's file name (the view serves nothing else)
# The served kind only: 32 hex characters of a keyed hash (TOKEN_HEX), never
# the older 12 of a plain hash, which a guess at the text could find
TOKEN_HEX = 32
# The longest text record_speech takes (characters)
MAX_RECORDING_TEXT = 20000
RECORDING = re.compile(
    rf"^[a-z0-9-]{{1,40}}-\d{{4}}-\d{{2}}-\d{{2}}-[0-9a-f]{{{TOKEN_HEX}}}\.mp3\Z"
)
# The house's own key for recordings' names (made once, kept in .storage)
SECRET_STORE = f"{DOMAIN}.speech"
# Tags reach ffmpeg as one argument each (no shell); control characters are dropped
TAG = vol.All(cv.string, vol.Length(max=120))

RECORD_SCHEMA = vol.Schema(
    {
        # A day's brief is a few thousand characters: room for far more, not a book
        vol.Required("message"): vol.All(cv.string, vol.Length(max=MAX_RECORDING_TEXT)),
        vol.Required("name"): vol.Match(NAME),
        vol.Optional("title"): TAG,
        vol.Optional("artist"): TAG,
        vol.Optional("keep_latest", default=True): cv.boolean,
        vol.Optional("force", default=False): cv.boolean,
    }
)

SENTENCE = re.compile(r".+?(?:[.!?;]+(?=\s|$)|$)", re.S)


def speech_dir(hass: HomeAssistant) -> Path:
    """Where the recordings are kept: /config/raineworks_dashboards/speech."""
    return Path(hass.config.path(DOMAIN, "speech"))


def segments(text: str, limit: int = SEGMENT_MAX) -> list[str]:
    """The text as segments of whole sentences, `limit` characters at most,
    a paragraph each where it fits (a sentence longer than `limit` is split
    between words). Empty for a text with nothing to say."""
    parts: list[str] = []
    for paragraph in (p.strip() for p in text.splitlines()):
        chunk = ""
        for sentence in (s.strip() for s in SENTENCE.findall(paragraph)):
            if not sentence:
                continue
            pieces = [sentence]
            if len(sentence) > limit:
                pieces, line = [], ""
                for word in sentence.split():
                    if line and len(line) + 1 + len(word) > limit:
                        pieces.append(line)
                        line = ""
                    line = f"{line} {word}".strip()
                pieces.append(line)
            for piece in pieces:
                if chunk and len(chunk) + 1 + len(piece) > limit:
                    parts.append(chunk)
                    chunk = ""
                chunk = f"{chunk} {piece}".strip()
        if chunk:
            parts.append(chunk)
    return parts


def file_pattern(name: str) -> re.Pattern[str]:
    """A recording of `name`: <name>-<YYYY-MM-DD>-<hex>.mp3 (any length of hex, so
    pruning also removes ones named the older way)."""
    return re.compile(
        rf"^{re.escape(name)}-\d{{4}}-\d{{2}}-\d{{2}}-[0-9a-f]{{12,64}}\.mp3\Z"
    )


def _clean(tag: str | None) -> str:
    return "".join(c for c in tag or "" if c.isprintable()).strip()


def ffmpeg_binary(hass: HomeAssistant) -> str:
    """The ffmpeg Home Assistant uses (its ffmpeg integration's), else the one on
    the PATH."""
    # Loaded only to record (Home Assistant's ffmpeg integration names its binary)
    from homeassistant.components.ffmpeg import get_ffmpeg_manager  # noqa: PLC0415

    try:
        return get_ffmpeg_manager(hass).binary
    except ValueError:
        return "ffmpeg"


def join_command(
    binary: str,
    inputs: list[Path],
    out: Path,
    title: str,
    artist: str,
    max_seconds: float | None = None,
) -> list[str]:
    """ffmpeg's arguments: each segment the same mono format, a pause after
    every one but the last, joined into one MP3 with its tags (cut at
    `max_seconds`, when given)."""
    filters = []
    for i in range(len(inputs)):
        pad = f",apad=pad_dur={PAUSE_SECONDS}" if i < len(inputs) - 1 else ""
        filters.append(
            f"[{i}:a]aresample=44100,aformat=sample_fmts=fltp:channel_layouts=mono{pad}[a{i}]"
        )
    joined = "".join(f"[a{i}]" for i in range(len(inputs)))
    filters.append(f"{joined}concat=n={len(inputs)}:v=0:a=1[out]")
    args = [binary, "-hide_banner", "-nostdin", "-y"]
    for path in inputs:
        args += ["-i", str(path)]
    args += ["-filter_complex", ";".join(filters), "-map", "[out]"]
    args += ["-c:a", "libmp3lame", "-b:a", "96k", "-id3v2_version", "3"]
    if max_seconds:
        args += ["-t", str(max_seconds)]
    if title:
        args += ["-metadata", f"title={title}"]
    if artist:
        args += ["-metadata", f"artist={artist}"]
    return [*args, str(out)]


def duration_of(stderr: str) -> float | None:
    """The joined file's length, from ffmpeg's last progress line (time=…)."""
    times = re.findall(r"time=(\d+):(\d+):(\d+(?:\.\d+)?)", stderr)
    if not times:
        return None
    hours, minutes, seconds = times[-1]
    return round(int(hours) * 3600 + int(minutes) * 60 + float(seconds), 2)


async def run_ffmpeg(args: list[str], timeout: float) -> tuple[int | None, str]:
    """Run ffmpeg: its exit code (None when it took longer than `timeout`) and
    its log. Never left running: killed and reaped when it times out or the
    caller is cancelled (Home Assistant stopping). Raises OSError when there's
    no ffmpeg."""
    process = await asyncio.create_subprocess_exec(
        *args, stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.PIPE
    )
    try:
        async with asyncio.timeout(timeout):
            _, stderr = await process.communicate()
    except TimeoutError:
        return None, ""
    finally:
        if process.returncode is None:
            process.kill()
            await process.wait()
    return process.returncode, stderr.decode(errors="replace")


async def join(
    binary: str,
    audio: list[tuple[str, bytes]],
    out: Path,
    title: str,
    artist: str,
    max_seconds: float | None = None,
) -> float | None:
    """Join the segments' audio (extension, bytes) into `out`; its duration.
    Raises HomeAssistantError when ffmpeg fails or takes too long."""
    folder = Path(await asyncio.to_thread(tempfile.mkdtemp, prefix=f"{DOMAIN}-"))
    try:
        inputs = [folder / f"{i}.{ext or 'mp3'}" for i, (ext, _) in enumerate(audio)]
        partial = folder / "joined.mp3"

        def write() -> None:
            for path, (_, data) in zip(inputs, audio, strict=True):
                path.write_bytes(data)

        await asyncio.to_thread(write)
        code, log = await run_ffmpeg(
            join_command(binary, inputs, partial, title, artist, max_seconds),
            JOIN_TIMEOUT,
        )
        if code is None:
            raise HomeAssistantError("ffmpeg took too long to join the speech")
        if code != 0:
            _LOGGER.warning("ffmpeg couldn't join the speech: %s", log[-500:])
            raise HomeAssistantError("ffmpeg couldn't join the speech")

        def keep() -> None:
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(partial, out)

        await asyncio.to_thread(keep)
        return duration_of(log)
    finally:
        await asyncio.to_thread(shutil.rmtree, folder, True)


async def measure(binary: str, path: Path) -> float | None:
    """A recording's length (ffmpeg decodes it); None when ffmpeg can't tell."""
    args = [binary, "-hide_banner", "-nostdin", "-i", str(path), "-f", "null", "-"]
    try:
        code, log = await run_ffmpeg(args, JOIN_TIMEOUT)
    except OSError:
        return None
    return duration_of(log) if code is not None else None


class Recorder:
    """Records speech in the house's voice (the Announcer's)."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        # One recording at a time: two of the same text would write one file twice
        self.lock = asyncio.Lock()
        self._secret: bytes | None = None

    async def secret(self) -> bytes:
        """The house's key for recordings' names: random, made on first use and
        kept in Home Assistant's storage, so a name can't be worked out from the
        text (the recordings are served without a login) but the same text
        still gets the same name."""
        if self._secret is None:
            store: Store[dict[str, str]] = Store(self.hass, 1, SECRET_STORE)
            saved = await store.async_load() or {}
            key = saved.get("key")
            if not isinstance(key, str) or len(key) < 64:
                key = secrets.token_hex(32)
                await store.async_save({"key": key})
            self._secret = bytes.fromhex(key)
        return self._secret

    def voice(self) -> tuple[str | None, dict[str, Any]]:
        # The announcements' voice, read at each recording (options can change)
        from .announce import Announcer  # noqa: PLC0415

        return Announcer(self.hass).voice()

    async def speak(
        self, text: str, engine: str, options: dict[str, Any]
    ) -> tuple[str, bytes]:
        """One segment's speech (extension, bytes), retried once."""
        # Loaded only to record (Home Assistant's own text-to-speech)
        from homeassistant.components import tts  # noqa: PLC0415

        media_id = tts.generate_media_source_id(
            self.hass, text, engine=engine, options=options or None, cache=False
        )
        for attempt in (1, 2):
            try:
                async with asyncio.timeout(SEGMENT_TIMEOUT):
                    return await tts.async_get_media_source_audio(self.hass, media_id)
            except (TimeoutError, HomeAssistantError, ValueError) as err:
                if attempt == 2:
                    raise HomeAssistantError(
                        f"Text-to-speech failed on a segment: {err}"
                    ) from err
                _LOGGER.warning("A segment's speech failed; trying again: %s", err)
        raise AssertionError("unreachable")

    def url(self, file: str) -> str:
        path = f"{URL_PATH}/{file}"
        try:
            return get_url(self.hass, prefer_external=True) + path
        except NoURLAvailableError:
            return path

    async def record(self, data: dict[str, Any]) -> dict[str, Any]:
        engine, options = self.voice()
        if engine is None:
            raise HomeAssistantError("No text-to-speech engine in Home Assistant")
        parts = segments(data["message"])
        if not parts:
            raise HomeAssistantError("Nothing to say")
        name = data["name"]
        title, artist = _clean(data.get("title")), _clean(data.get("artist"))
        digest = hmac.new(
            await self.secret(),
            json.dumps([engine, options, parts, title, artist]).encode(),
            hashlib.sha256,
        ).hexdigest()[:TOKEN_HEX]
        today: date = dt_util.now().date()
        file = f"{name}-{today:%Y-%m-%d}-{digest}.mp3"
        folder = speech_dir(self.hass)
        out = folder / file
        async with self.lock:
            cached = not data["force"] and await asyncio.to_thread(out.is_file)
            binary = ffmpeg_binary(self.hass)
            if cached:
                duration = await measure(binary, out)
            else:
                audio = [await self.speak(part, engine, options) for part in parts]
                duration = await join(binary, audio, out, title, artist)
            if data["keep_latest"]:
                await asyncio.to_thread(prune, folder, name, file)
        return {
            "url": self.url(file),
            "file": file,
            "duration": duration,
            "segments": len(parts),
            "cached": cached,
        }


def prune(folder: Path, name: str, keep: str) -> int:
    """Remove `name`'s other recordings; how many. Run in the executor."""
    if not folder.is_dir():
        return 0
    pattern = file_pattern(name)
    removed = 0
    for path in folder.iterdir():
        if path.name != keep and pattern.match(path.name):
            path.unlink(missing_ok=True)
            removed += 1
    return removed


class SpeechView(HomeAssistantView):
    """GET a recording, without a login: the speakers fetch it with no token, and
    a later replay (the Daily dialog's Play on) needs a URL that doesn't expire.
    Its name can't be guessed: 128 bits of a hash keyed with the house's own
    secret. Nothing but a recording's name is served, and never one named the
    older way (a plain hash of the text)."""

    url = URL_PATH + "/{name}"
    name = f"api:{DOMAIN}:speech"
    requires_auth = False

    async def get(self, request: web.Request, name: str) -> web.StreamResponse:
        hass: HomeAssistant = request.app["hass"]
        if not RECORDING.match(name):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        path = speech_dir(hass) / name
        if not await hass.async_add_executor_job(path.is_file):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        return web.FileResponse(path, headers={"Content-Type": "audio/mpeg"})


@callback
def async_register_record_speech(hass: HomeAssistant) -> None:
    """The record_speech action, and the view that serves its recordings."""
    hass.http.register_view(SpeechView())
    recorder = Recorder(hass)

    async def record(call: ServiceCall) -> dict[str, Any]:
        return await recorder.record(dict(call.data))

    hass.services.async_register(
        DOMAIN,
        "record_speech",
        record,
        schema=RECORD_SCHEMA,
        supports_response=SupportsResponse.OPTIONAL,
    )
