"""The announcements' chimes, served to the speakers and TVs.

A holiday's sounds (copied into `sounds/` by the build) and a plain two-note
chime made here, so no sound file needs a licence and no other integration
(Chime TTS) has to splice one in front of the speech. Music Assistant plays a
chime by URL before an announcement (`pre_announce_url`), and a synced message
queues it before the speech; either way the speakers fetch it without a token,
so it's handed out as a short-lived signed URL, as the voice clips are.
"""

from __future__ import annotations

from datetime import timedelta
from functools import cache
from http import HTTPStatus
import io
import math
from pathlib import Path
import re
import struct
import wave

from aiohttp import web
from homeassistant.components.http import HomeAssistantView, auth
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.network import NoURLAvailableError, get_url

from .const import DOMAIN

SOUNDS = Path(__file__).parent / "sounds"
SOUNDS_URL = f"/api/{DOMAIN}/sounds"
# The plain chime, made in memory (never a file in `sounds/`)
CHIME = "chime.wav"
SOUND_FILE = re.compile(r"^[a-z0-9-]+\.mp3$")
# Long enough for the speakers to fetch it (Music Assistant can take 15s to start)
SIGNED_FOR = timedelta(minutes=5)
RATE = 22050


@cache
def chime_wav() -> bytes:
    """A soft two-note chime (E5 then C5, each ringing out), 16-bit mono WAV."""
    samples: list[int] = []
    for start, freq in ((0.0, 659.25), (0.28, 523.25)):
        offset = int(start * RATE)
        length = int(0.9 * RATE)
        if len(samples) < offset + length:
            samples += [0] * (offset + length - len(samples))
        for i in range(length):
            t = i / RATE
            # A bell's attack (5ms) and decay, a quiet octave above for shimmer
            envelope = min(1.0, t / 0.005) * math.exp(-t * 5)
            tone = math.sin(2 * math.pi * freq * t)
            tone += 0.25 * math.sin(4 * math.pi * freq * t)
            samples[offset + i] += int(9000 * envelope * tone)
    # 250ms of silence after, so the speech doesn't start on the last note's tail
    samples += [0] * int(0.25 * RATE)
    clipped = (max(-32767, min(32767, s)) for s in samples)
    out = io.BytesIO()
    with wave.open(out, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(RATE)
        wav.writeframes(b"".join(struct.pack("<h", s) for s in clipped))
    return out.getvalue()


def sound_url(hass: HomeAssistant, name: str) -> str | None:
    """An absolute signed URL the speakers can fetch `name` from (CHIME, or a
    holiday's `<clip>.mp3`); None when Home Assistant has no URL to give."""
    path = auth.async_sign_path(hass, f"{SOUNDS_URL}/{name}", SIGNED_FOR)
    try:
        return get_url(hass, prefer_external=True) + path
    except NoURLAvailableError:
        return None


class SoundView(HomeAssistantView):
    """GET a chime: by its signed URL (the speakers, the TVs) or signed in."""

    url = SOUNDS_URL + "/{name}"
    name = f"api:{DOMAIN}:sound"
    requires_auth = True

    async def get(self, request: web.Request, name: str) -> web.StreamResponse:
        hass: HomeAssistant = request.app["hass"]
        if name == CHIME:
            return web.Response(body=chime_wav(), content_type="audio/wav")
        if not SOUND_FILE.match(name):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        path = SOUNDS / name
        if not await hass.async_add_executor_job(path.is_file):
            return web.Response(status=HTTPStatus.NOT_FOUND)
        return web.FileResponse(path, headers={"Content-Type": "audio/mpeg"})


@callback
def async_register_sound_view(hass: HomeAssistant) -> None:
    """Serve the chimes (once, at the integration's setup)."""
    hass.http.register_view(SoundView())
