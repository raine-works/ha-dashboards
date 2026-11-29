"""Speech recorded to one file: its segments, the join, the older files removed."""

import asyncio
import hashlib
import hmac
import json
from pathlib import Path
import shutil

from homeassistant.core import HomeAssistant
from homeassistant.exceptions import HomeAssistantError
import pytest
import voluptuous as vol

from custom_components.raineworks_dashboards import sounds, speech
from custom_components.raineworks_dashboards.speech import segments

HOUSE = {"house": {"tts": {"engine": "tts.house", "voice": "eve"}}}
HAS_FFMPEG = shutil.which("ffmpeg") is not None
TOKEN = "0123456789abcdef0123456789abcdef"


def test_segments_keep_whole_sentences_under_the_limit() -> None:
    text = "One. Two is longer!\n\nThree; four?\nFive"
    # A sentence too long for one segment splits between words, then fills up
    assert segments(text, limit=12) == [
        "One. Two is",
        "longer!",
        "Three; four?",
        "Five",
    ]
    # A paragraph each where it fits
    assert segments(text) == ["One. Two is longer!", "Three; four?", "Five"]
    assert segments("   \n  ") == []
    long = "word " * 200
    assert all(len(part) <= 450 for part in segments(long))
    assert " ".join(segments(long)) == long.strip()


def test_join_command_pads_all_but_the_last_and_tags() -> None:
    args = speech.join_command(
        "ffmpeg",
        [Path("a.mp3"), Path("b.wav")],
        Path("out.mp3"),
        "Daily Brief",
        "Monday",
    )
    graph = args[args.index("-filter_complex") + 1]
    assert graph.count("apad") == 1 and "concat=n=2" in graph
    assert args[-5:-3] == ["-metadata", "title=Daily Brief"]
    assert args[-1] == "out.mp3"


def test_duration_from_ffmpegs_last_progress_line() -> None:
    log = "size= 1kB time=00:00:01.00 bitrate=\nsize= 9kB time=00:01:02.50 bitrate="
    assert speech.duration_of(log) == 62.5
    assert speech.duration_of("no progress") is None


@pytest.fixture
def recorded(hass: HomeAssistant, monkeypatch, tmp_path) -> list[str]:
    """The speech stubbed (a short WAV per segment), the folder in tmp_path."""
    said: list[str] = []
    hass.states.async_set("tts.house", "unknown")

    async def speak(self, text, engine, options):
        assert engine == "tts.house" and options == {"voice": "eve"}
        said.append(text)
        return "wav", sounds.chime_wav()

    monkeypatch.setattr(speech.Recorder, "speak", speak)
    monkeypatch.setattr(speech, "speech_dir", lambda hass: tmp_path)
    monkeypatch.setattr(speech, "ffmpeg_binary", lambda hass: "ffmpeg")
    return said


async def record(hass: HomeAssistant, **data):
    return await hass.services.async_call(
        "raineworks_dashboards",
        "record_speech",
        {"message": "Good morning. It's sunny.", "name": "daily-brief", **data},
        blocking=True,
        return_response=True,
    )


@pytest.mark.skipif(not HAS_FFMPEG, reason="needs ffmpeg")
async def test_records_one_file_and_answers_it_again(
    hass: HomeAssistant, recorded, setup, tmp_path
) -> None:
    await setup(HOUSE)
    first = await record(hass, title="Daily Brief", artist="Monday")
    assert first["cached"] is False and first["segments"] == 1
    assert speech.file_pattern("daily-brief").match(first["file"])
    assert first["url"].endswith(f"/api/raineworks_dashboards/speech/{first['file']}")
    assert (tmp_path / first["file"]).stat().st_size > 1000
    assert first["duration"] and first["duration"] > 1
    # The same text again: the same file, measured, not spoken again
    again = await record(hass, title="Daily Brief", artist="Monday")
    assert again["cached"] is True and again["file"] == first["file"]
    assert again["duration"] == pytest.approx(first["duration"], abs=0.2)
    assert len(recorded) == 1


@pytest.mark.skipif(not HAS_FFMPEG, reason="needs ffmpeg")
async def test_joins_segments_and_keeps_only_the_latest(
    hass: HomeAssistant, recorded, setup, tmp_path, monkeypatch
) -> None:
    monkeypatch.setattr(speech, "SEGMENT_MAX", 10)
    # The older kind of name too (12 hex): pruned like any other of its name
    (tmp_path / "daily-brief-2026-01-01-0123456789ab.mp3").write_bytes(b"old")
    (tmp_path / f"daily-scripture-2026-01-01-{TOKEN}.mp3").write_bytes(b"other")
    (tmp_path / "notes.txt").write_bytes(b"not ours")
    await setup(HOUSE)
    monkeypatch.setattr(
        speech, "segments", lambda text, limit=10: ["Good morning.", "It's sunny."]
    )
    response = await record(hass)
    assert recorded == ["Good morning.", "It's sunny."]
    # Two chimes and a pause: longer than one
    assert response["duration"] > 2.5
    names = sorted(p.name for p in tmp_path.iterdir())
    assert names == sorted(
        [response["file"], f"daily-scripture-2026-01-01-{TOKEN}.mp3", "notes.txt"]
    )


async def test_a_failed_segment_says_so_and_keeps_nothing(
    hass: HomeAssistant, recorded, setup, tmp_path, monkeypatch
) -> None:
    async def speak(self, text, engine, options):
        raise HomeAssistantError("the engine is down")

    monkeypatch.setattr(speech.Recorder, "speak", speak)
    await setup(HOUSE)
    with pytest.raises(HomeAssistantError, match="engine is down"):
        await record(hass)
    assert list(tmp_path.iterdir()) == []


async def test_a_name_that_could_leave_the_folder_is_refused(
    hass: HomeAssistant, recorded, setup
) -> None:
    await setup(HOUSE)
    for name in ("../config", "Daily", "a/b", "", "daily-brief\n"):
        with pytest.raises(vol.Invalid):
            await record(hass, name=name)


async def test_nothing_to_say(hass: HomeAssistant, recorded, setup) -> None:
    await setup(HOUSE)
    with pytest.raises(HomeAssistantError, match="Nothing to say"):
        await record(hass, message="   ")


async def test_recordings_are_served_without_a_login_and_nothing_else(
    hass: HomeAssistant, recorded, setup, tmp_path, hass_client_no_auth
) -> None:
    """The speakers fetch it with no token; only a recording's own name is served,
    from its folder (no /config/www needed)."""
    await setup(HOUSE)
    file = f"daily-brief-2026-11-29-{TOKEN}.mp3"
    (tmp_path / file).write_bytes(b"ID3 audio")
    (tmp_path / "notes.txt").write_bytes(b"not a recording")
    client = await hass_client_no_auth()
    response = await client.get(f"{speech.URL_PATH}/{file}")
    assert response.status == 200 and response.content_type == "audio/mpeg"
    assert await response.read() == b"ID3 audio"
    for name in (
        "notes.txt",
        f"daily-brief-2026-11-29-{TOKEN}.wav",
        # The older kind of name (a plain hash a guess at the text could find)
        "daily-brief-2026-11-29-0123456789ab.mp3",
        "..%2Fsecrets.yaml",
    ):
        assert (await client.get(f"{speech.URL_PATH}/{name}")).status in (400, 404)
    # A recording's name that isn't there
    missing = f"daily-brief-2026-11-28-{TOKEN}.mp3"
    assert (await client.get(f"{speech.URL_PATH}/{missing}")).status == 404


async def test_ffmpeg_is_never_left_running() -> None:
    """Cancelled (Home Assistant stopping) or too slow, the process is killed and
    reaped, not left behind."""
    started: list[asyncio.subprocess.Process] = []
    real = asyncio.create_subprocess_exec

    async def spy(*args, **kwargs):
        process = await real(*args, **kwargs)
        started.append(process)
        return process

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(asyncio, "create_subprocess_exec", spy)
        task = asyncio.ensure_future(speech.run_ffmpeg(["sleep", "30"], 60))
        await asyncio.sleep(0.2)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task
        assert started[-1].returncode is not None
        code, _ = await speech.run_ffmpeg(["sleep", "30"], 0.2)
        assert code is None and started[-1].returncode is not None


async def test_a_names_hash_is_keyed_with_the_houses_secret(
    hass: HomeAssistant, recorded, setup, monkeypatch, hass_storage
) -> None:
    """The same text gets the same name (so it's reused), but a name can't be
    worked out from the text alone: it's keyed with a secret only this house
    has, made once and kept in its storage."""

    async def join(binary, audio, out, title, artist):
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_bytes(b"ID3")
        return 1.0

    async def measure(binary, path):
        return 1.0

    monkeypatch.setattr(speech, "join", join)
    monkeypatch.setattr(speech, "measure", measure)
    await setup(HOUSE)
    first = await record(hass)
    assert speech.RECORDING.match(first["file"])
    token = first["file"].rsplit("-", 1)[1].removesuffix(".mp3")
    # The secret was made and saved: 32 random bytes
    key = bytes.fromhex(hass_storage[speech.SECRET_STORE]["data"]["key"])
    assert len(key) == 32
    payload = json.dumps(
        [
            "tts.house",
            {"voice": "eve"},
            ["Good morning. It's sunny."],
            "",
            "",
        ]
    ).encode()
    assert token == hmac.new(key, payload, hashlib.sha256).hexdigest()[:32]
    # Not the plain hash anyone could work out from the text
    assert token[:12] != hashlib.sha256(payload).hexdigest()[:12]
    # The same text again: the same name; a new recorder (a restart) reads the
    # same secret rather than making another
    assert (await record(hass, force=True))["file"] == first["file"]
    assert await speech.Recorder(hass).secret() == key
