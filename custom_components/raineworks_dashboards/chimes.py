"""The house's own chimes: sounds an administrator uploads to play before a message.

Uploaded in the options' Chimes step (Home Assistant's file upload), each is
converted with ffmpeg to a short mono MP3 (CHIME_MAX_SECONDS at most) and kept
in /config/raineworks_dashboards/chimes as `<id>.mp3`. The options keep their
names (`chimes`: id → name) and which one is the house's chime (`chime`; none
is the integration's own two-note chime). A holiday's sound still takes its
place in a holiday's days (announce.py).
"""

from __future__ import annotations

import asyncio
from pathlib import Path
import re
import shutil
import tempfile
from typing import Any

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
from homeassistant.util import slugify

from .const import DOMAIN

CONF_CHIMES = "chimes"
CONF_CHIME = "chime"
# The options form's value for the integration's own chime: the colon is outside
# CHIME_ID, so no upload's id (even one called Raineworks) can ever be it
OURS = ":raineworks"
# A chime is a moment before the message, never a song
CHIME_MAX_SECONDS = 10
# What ffmpeg is handed at most (a long file is cut, never refused, under this)
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
CONVERT_TIMEOUT = 30.0
CHIME_ID = re.compile(r"^[a-z0-9-]{1,40}\Z")


class ChimeError(HomeAssistantError):
    """An upload that can't be a chime; `reason` is the options form's error key
    (too_big, not_audio, no_ffmpeg)."""

    def __init__(self, reason: str, message: str) -> None:
        super().__init__(message)
        self.reason = reason


def chimes_dir(hass: HomeAssistant) -> Path:
    """Where the chimes are kept: /config/raineworks_dashboards/chimes."""
    return Path(hass.config.path(DOMAIN, "chimes"))


def chime_id(name: str, taken: set[str]) -> str:
    """An id for a chime called `name`: its slug, numbered when it's taken.
    Only `CHIME_ID`'s characters, so it can't name a path outside the folder."""
    base = re.sub(r"[^a-z0-9]+", "-", slugify(name) if name.strip() else "")
    base = base[:34].strip("-")
    if not base or (base == "unknown" and not re.search(r"[a-z0-9]", name.lower())):
        base = "chime"
    found, number = base, 2
    while found in taken:
        found = f"{base}-{number}"
        number += 1
    return found


def chime_path(hass: HomeAssistant, chime: str | None) -> Path | None:
    """The file of an uploaded chime by its id; None when there's no such chime."""
    if not chime or not CHIME_ID.match(chime):
        return None
    path = chimes_dir(hass) / f"{chime}.mp3"
    return path if path.is_file() else None


def house_chime(hass: HomeAssistant, options: dict[str, Any]) -> Path | None:
    """The house's chime (its uploaded file), or None for the integration's own."""
    return chime_path(hass, options.get(CONF_CHIME))


def convert_command(binary: str, source: Path, out: Path) -> list[str]:
    """ffmpeg's arguments: the first CHIME_MAX_SECONDS of any audio, as a mono MP3
    (the format the speakers all take), with no metadata carried over."""
    return [
        binary,
        "-hide_banner",
        "-nostdin",
        "-y",
        "-i",
        str(source),
        "-t",
        str(CHIME_MAX_SECONDS),
        "-vn",
        "-map_metadata",
        "-1",
        "-ac",
        "1",
        "-ar",
        "44100",
        "-c:a",
        "libmp3lame",
        "-b:a",
        "128k",
        str(out),
    ]


async def save_chime(hass: HomeAssistant, binary: str, source: Path, out: Path) -> None:
    """Convert an uploaded file to a chime at `out`. Raises ChimeError when it's
    too big, isn't audio ffmpeg can read, takes too long, or there's no ffmpeg;
    nothing is left at `out` then."""
    size = await hass.async_add_executor_job(lambda: source.stat().st_size)
    if size > MAX_UPLOAD_BYTES:
        raise ChimeError("too_big", "The file is too big for a chime")
    folder = Path(await asyncio.to_thread(tempfile.mkdtemp, prefix=f"{DOMAIN}-"))
    try:
        partial = folder / "chime.mp3"
        try:
            process = await asyncio.create_subprocess_exec(
                *convert_command(binary, source, partial),
                stdout=asyncio.subprocess.DEVNULL,
                stderr=asyncio.subprocess.DEVNULL,
            )
        except OSError as err:
            raise ChimeError("no_ffmpeg", f"ffmpeg isn't available: {err}") from err
        try:
            async with asyncio.timeout(CONVERT_TIMEOUT):
                await process.wait()
        except TimeoutError:
            process.kill()
            raise ChimeError(
                "not_audio", "Converting the chime took too long"
            ) from None
        made = await hass.async_add_executor_job(
            lambda: partial.is_file() and partial.stat().st_size > 0
        )
        if process.returncode != 0 or not made:
            raise ChimeError("not_audio", "That file isn't audio")

        def keep() -> None:
            out.parent.mkdir(parents=True, exist_ok=True)
            shutil.move(partial, out)

        await hass.async_add_executor_job(keep)
    finally:
        await asyncio.to_thread(shutil.rmtree, folder, True)


async def remove_chime(hass: HomeAssistant, chime: str) -> None:
    """Delete an uploaded chime's file (gone already is fine)."""
    if path := chime_path(hass, chime):
        await hass.async_add_executor_job(lambda: path.unlink(missing_ok=True))
