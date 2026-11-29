"""The house's own chimes: uploaded in the options, converted, played first."""

from datetime import datetime
import math
from pathlib import Path
import shutil
import struct
import uuid
import wave

from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.util import dt as dt_util
import pytest

from custom_components.raineworks_dashboards import (
    announce,
    chimes,
    config_flow,
    speech,
)

HAS_FFMPEG = shutil.which("ffmpeg") is not None
SOUNDS = Path(__file__).parent.parent / "packages/ui/src/components/holiday/sounds"


def tone(path: Path, seconds: float) -> Path:
    """A WAV of a plain tone, `seconds` long."""
    rate = 8000
    with wave.open(str(path), "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(rate)
        wav.writeframes(
            b"".join(
                struct.pack("<h", int(8000 * math.sin(i / 10)))
                for i in range(int(rate * seconds))
            )
        )
    return path


def at(day: int, month: int) -> datetime:
    return datetime(2026, month, day, 12, tzinfo=dt_util.get_default_time_zone())


def test_a_chimes_id_is_its_name_safely() -> None:
    assert chimes.chime_id("Doorbell Ding", set()) == "doorbell-ding"
    assert chimes.chime_id("Doorbell Ding", {"doorbell-ding"}) == "doorbell-ding-2"
    # Nothing that could leave the folder, and never empty
    assert chimes.chime_id("../../secrets", set()) == "secrets"
    assert chimes.chime_id("!!!", set()) == "chime"
    assert chimes.CHIME_ID.match(chimes.chime_id("x" * 200, set()))


async def test_only_an_uploaded_chimes_own_file(hass: HomeAssistant) -> None:
    folder = chimes.chimes_dir(hass)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "ding.mp3").write_bytes(b"ID3")
    assert chimes.chime_path(hass, "ding") == folder / "ding.mp3"
    for bad in ("../ding", "ding.mp3", "Ding", "", None, "missing"):
        assert chimes.chime_path(hass, bad) is None


@pytest.fixture
def uploads(monkeypatch, tmp_path) -> dict:
    """Home Assistant's file upload stubbed: `add(path)` gives a file in tmp_path
    an upload id; ffmpeg is the one on the PATH."""
    monkeypatch.setattr(speech, "ffmpeg_binary", lambda hass: "ffmpeg")
    files: dict[str, Path] = {}

    def add(path: Path) -> str:
        file_id = uuid.uuid4().hex
        files[file_id] = path
        return file_id

    def take(hass, file_id, dest):
        shutil.copyfile(files[file_id], dest)
        return files[file_id].name

    monkeypatch.setattr(config_flow, "_take_upload", take)
    return {"folder": tmp_path, "add": add}


async def _chimes(hass: HomeAssistant, entry, data: dict):
    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {"next_step_id": "chimes"}
    )
    assert result["type"] is FlowResultType.FORM and result["step_id"] == "chimes"
    result = await hass.config_entries.options.async_configure(result["flow_id"], data)
    # Saving reloads the entry: let it finish before the next
    await hass.async_block_till_done()
    return result


@pytest.mark.skipif(not HAS_FFMPEG, reason="needs ffmpeg")
async def test_an_upload_becomes_the_house_chime(
    hass: HomeAssistant, setup, uploads
) -> None:
    entry = await setup()
    ding = uploads["add"](tone(uploads["folder"] / "Doorbell_Ding.wav", 1))
    result = await _chimes(hass, entry, {"upload": ding})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert entry.options[chimes.CONF_CHIMES] == {"doorbell-ding": "Doorbell Ding"}
    assert entry.options[chimes.CONF_CHIME] == "doorbell-ding"
    saved = chimes.chimes_dir(hass) / "doorbell-ding.mp3"
    assert saved.read_bytes()[:3] in (b"ID3", b"\xff\xfb", b"\xff\xf3")
    # Named in the form: that name, its own id beside the first
    two = uploads["add"](tone(uploads["folder"] / "two.wav", 1))
    await _chimes(hass, entry, {"upload": two, "name": "Doorbell Ding"})
    assert entry.options[chimes.CONF_CHIMES] == {
        "doorbell-ding": "Doorbell Ding",
        "doorbell-ding-2": "Doorbell Ding",
    }
    assert entry.options[chimes.CONF_CHIME] == "doorbell-ding-2"


@pytest.mark.skipif(not HAS_FFMPEG, reason="needs ffmpeg")
async def test_a_long_upload_is_cut_to_a_chimes_length(
    hass: HomeAssistant, setup, uploads
) -> None:
    entry = await setup()
    song = uploads["add"](
        tone(uploads["folder"] / "song.wav", chimes.CHIME_MAX_SECONDS + 5)
    )
    await _chimes(hass, entry, {"upload": song})
    length = await speech.measure("ffmpeg", chimes.chimes_dir(hass) / "song.mp3")
    assert length is not None
    assert length <= chimes.CHIME_MAX_SECONDS + 0.2


@pytest.mark.skipif(not HAS_FFMPEG, reason="needs ffmpeg")
async def test_what_isnt_audio_is_refused(hass: HomeAssistant, setup, uploads) -> None:
    entry = await setup()
    notes = uploads["folder"] / "notes.txt"
    notes.write_text("not a sound")
    result = await _chimes(hass, entry, {"upload": uploads["add"](notes)})
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == {"upload": "not_audio"}
    assert chimes.CONF_CHIMES not in entry.options
    assert not chimes.chimes_dir(hass).exists() or not any(
        chimes.chimes_dir(hass).iterdir()
    )


async def test_too_big_is_refused(
    hass: HomeAssistant, setup, uploads, monkeypatch
) -> None:
    monkeypatch.setattr(chimes, "MAX_UPLOAD_BYTES", 10)
    entry = await setup()
    big = uploads["folder"] / "big.wav"
    big.write_bytes(b"x" * 100)
    result = await _chimes(hass, entry, {"upload": uploads["add"](big)})
    assert result["errors"] == {"upload": "too_big"}


async def test_removing_the_house_chime_goes_back_to_ours(
    hass: HomeAssistant, setup
) -> None:
    entry = await setup(
        {
            chimes.CONF_CHIMES: {"ding": "Ding", "dong": "Dong"},
            chimes.CONF_CHIME: "ding",
        }
    )
    folder = chimes.chimes_dir(hass)
    folder.mkdir(parents=True, exist_ok=True)
    for name in ("ding", "dong"):
        (folder / f"{name}.mp3").write_bytes(b"ID3")
    result = await _chimes(hass, entry, {chimes.CONF_CHIME: "ding", "remove": ["ding"]})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert entry.options[chimes.CONF_CHIMES] == {"dong": "Dong"}
    assert entry.options[chimes.CONF_CHIME] is None
    assert not (folder / "ding.mp3").exists() and (folder / "dong.mp3").exists()
    # Picking one, uploading nothing
    await _chimes(hass, entry, {chimes.CONF_CHIME: "dong"})
    assert entry.options[chimes.CONF_CHIME] == "dong"
    # Back to the integration's own: a value of its own, since Home Assistant's
    # dropdown takes "" as nothing picked
    await _chimes(hass, entry, {chimes.CONF_CHIME: chimes.OURS})
    assert entry.options[chimes.CONF_CHIME] is None


async def test_which_chime_plays(hass: HomeAssistant, setup, monkeypatch) -> None:
    """The one a message asks for, else the holiday's, else the house's, else ours."""
    monkeypatch.setattr(announce, "SOUNDS", SOUNDS)
    await setup({chimes.CONF_CHIMES: {"ding": "Ding"}, chimes.CONF_CHIME: "ding"})
    folder = chimes.chimes_dir(hass)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "ding.mp3").write_bytes(b"ID3")
    (folder / "dong.mp3").write_bytes(b"ID3")
    announcer = announce.Announcer(hass)

    def chime(day=1, month=8, **data):
        return announcer.chime(
            {"chime": True, "holiday_chime": True, "chime_sound": "", **data},
            at(day, month),
        )

    assert chime() == folder / "ding.mp3"
    # A holiday's sound in its days
    assert chime(31, 10).name == "halloween-owl.mp3"
    assert chime(31, 10, holiday_chime=False) == folder / "ding.mp3"
    # Asked for: an uploaded one, even on a holiday, or one of the integration's
    assert chime(31, 10, chime_sound="dong") == folder / "dong.mp3"
    assert chime(chime_sound="new-year-horn").name == "new-year-horn.mp3"
    assert chime(chime=False) is None
    # The house chime's file gone: the integration's own
    (folder / "ding.mp3").unlink()
    assert chime() is None


async def test_a_failed_upload_removes_nothing(
    hass: HomeAssistant, setup, uploads, monkeypatch
) -> None:
    """Removing a chime and uploading what can't be one in one go: the form says
    so, and the chime is still there, file and all."""
    monkeypatch.setattr(chimes, "MAX_UPLOAD_BYTES", 10)
    entry = await setup(
        {chimes.CONF_CHIMES: {"ding": "Ding"}, chimes.CONF_CHIME: "ding"}
    )
    folder = chimes.chimes_dir(hass)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "ding.mp3").write_bytes(b"ID3")
    big = uploads["folder"] / "big.wav"
    big.write_bytes(b"x" * 100)
    result = await _chimes(
        hass, entry, {"upload": uploads["add"](big), "remove": ["ding"]}
    )
    assert result["errors"] == {"upload": "too_big"}
    assert (folder / "ding.mp3").exists()
    assert entry.options[chimes.CONF_CHIMES] == {"ding": "Ding"}


@pytest.mark.skipif(not HAS_FFMPEG, reason="needs ffmpeg")
async def test_replacing_a_chime_by_its_name_keeps_the_new_file(
    hass: HomeAssistant, setup, uploads
) -> None:
    """Removing Ding and uploading another Ding at once: the new one gets its own
    id, so removing the old file can't take the new one with it."""
    entry = await setup(
        {chimes.CONF_CHIMES: {"ding": "Ding"}, chimes.CONF_CHIME: "ding"}
    )
    folder = chimes.chimes_dir(hass)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "ding.mp3").write_bytes(b"ID3")
    new = uploads["add"](tone(uploads["folder"] / "Ding.wav", 1))
    await _chimes(hass, entry, {"upload": new, "remove": ["ding"]})
    assert entry.options[chimes.CONF_CHIMES] == {"ding-2": "Ding"}
    assert entry.options[chimes.CONF_CHIME] == "ding-2"
    assert (folder / "ding-2.mp3").stat().st_size > 100
    assert not (folder / "ding.mp3").exists()


async def test_no_ffmpeg_says_so(
    hass: HomeAssistant, setup, uploads, monkeypatch
) -> None:
    monkeypatch.setattr(speech, "ffmpeg_binary", lambda hass: "/no/such/ffmpeg")
    entry = await setup()
    clip = uploads["folder"] / "ding.wav"
    clip.write_bytes(b"RIFF")
    result = await _chimes(hass, entry, {"upload": uploads["add"](clip)})
    assert result["errors"] == {"upload": "no_ffmpeg"}


async def test_the_form_offers_ours_as_a_real_choice(
    hass: HomeAssistant, setup
) -> None:
    """Every choice has a value (an empty one can't be picked in the UI), and
    the form starts on the house's chime."""
    entry = await setup({chimes.CONF_CHIMES: {"ding": "Ding"}})
    result = await hass.config_entries.options.async_init(entry.entry_id)
    result = await hass.config_entries.options.async_configure(
        result["flow_id"], {"next_step_id": "chimes"}
    )
    field = next(k for k in result["data_schema"].schema if k == chimes.CONF_CHIME)
    picker = result["data_schema"].schema[field]
    values = [o["value"] for o in picker.config["options"]]
    assert values == [chimes.OURS, "ding"] and all(values)
    assert field.default() == chimes.OURS


async def test_ours_is_never_an_uploads_id(hass: HomeAssistant, setup) -> None:
    """A house that uploaded a chime called Raineworks (id raineworks) still has
    two choices: picking the integration's saves no chime, theirs saves theirs."""
    assert not chimes.CHIME_ID.match(chimes.OURS)
    entry = await setup({chimes.CONF_CHIMES: {"raineworks": "Raineworks"}})
    folder = chimes.chimes_dir(hass)
    folder.mkdir(parents=True, exist_ok=True)
    (folder / "raineworks.mp3").write_bytes(b"ID3")
    await _chimes(hass, entry, {chimes.CONF_CHIME: "raineworks"})
    assert entry.options[chimes.CONF_CHIME] == "raineworks"
    await _chimes(hass, entry, {chimes.CONF_CHIME: chimes.OURS})
    assert entry.options[chimes.CONF_CHIME] is None
