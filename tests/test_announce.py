"""Announcements on the speakers and TVs, in the house's voice, keeping quiet hours."""

from datetime import datetime, time
import io
from pathlib import Path
import wave

from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
import pytest
from pytest_homeassistant_custom_component.common import async_mock_service
import voluptuous as vol

from custom_components.raineworks_dashboards import announce as module, sounds
from custom_components.raineworks_dashboards.announce import chime_sound, in_quiet_hours

SOUNDS = Path(__file__).parent.parent / "packages/ui/src/components/holiday/sounds"
HOUSE = {
    "house": {
        "announce_speakers": ["media_player.kitchen", "media_player.ensuite"],
        "tts": {"engine": "tts.house", "voice": "eve"},
    }
}


def at(hour: int, day: int = 1, month: int = 8) -> datetime:
    return datetime(2026, month, day, hour, tzinfo=dt_util.get_default_time_zone())


@pytest.fixture
def house(hass: HomeAssistant, monkeypatch) -> dict:
    """Two speakers (the Library following the Kitchen), the Ensuite, a TV that's on."""
    monkeypatch.setattr(module, "SOUNDS", SOUNDS)
    monkeypatch.setattr(sounds, "SOUNDS", SOUNDS)
    ma = {"mass_player_type": "player"}
    hass.states.async_set(
        "media_player.kitchen",
        "idle",
        {
            **ma,
            "friendly_name": "Kitchen",
            "group_members": ["media_player.kitchen", "media_player.library"],
        },
    )
    hass.states.async_set(
        "media_player.library",
        "idle",
        {
            **ma,
            "friendly_name": "Library",
            "group_members": ["media_player.kitchen", "media_player.library"],
        },
    )
    hass.states.async_set(
        "media_player.ensuite", "idle", {**ma, "friendly_name": "Ensuite"}
    )
    hass.states.async_set(
        "media_player.garage", "unavailable", {**ma, "friendly_name": "Garage"}
    )
    er.async_get(hass).async_get_or_create(
        "media_player", "googletv", "tv", suggested_object_id="den_tv"
    )
    hass.states.async_set("media_player.den_tv", "playing")
    hass.states.async_set("tts.house", "unknown")
    return {
        "spoken": stub_urls(monkeypatch),
        "announce": async_mock_service(hass, "music_assistant", "play_announcement"),
        "tv": async_mock_service(hass, "media_player", "play_media"),
    }


SPEECH = "https://ha.example/api/tts_proxy/abc.mp3"


def stub_urls(monkeypatch) -> list[str]:
    """The speech and the sounds by URL, as Home Assistant would sign them; returns
    the messages spoken."""
    spoken: list[str] = []

    async def speech_url(self, message: str, cache: bool) -> str:
        spoken.append(message)
        return SPEECH

    monkeypatch.setattr(module.Announcer, "speech_url", speech_url)
    monkeypatch.setattr(
        module, "sound_url", lambda hass, name: f"https://ha.example/sounds/{name}"
    )
    return spoken


async def say(hass: HomeAssistant, **data):
    return await hass.services.async_call(
        "raineworks_dashboards",
        "announce",
        {"message": "Dinner is ready", **data},
        blocking=True,
        return_response=True,
    )


def test_quiet_hours() -> None:
    assert in_quiet_hours(time(23), time(22), time(7))
    assert in_quiet_hours(time(6, 59), time(22), time(7))
    assert not in_quiet_hours(time(7), time(22), time(7))
    assert in_quiet_hours(time(13), time(12), time(14))


def test_the_holidays_chime(monkeypatch) -> None:
    halloween = at(12, day=31, month=10)
    assert chime_sound(None, True, halloween, SOUNDS) == "halloween-owl.mp3"
    assert chime_sound(None, False, halloween, SOUNDS) is None
    assert chime_sound(None, True, at(12), SOUNDS) is None
    assert chime_sound("new-year-horn", False, at(12), SOUNDS) == "new-year-horn.mp3"
    assert chime_sound("no-such-sound", False, at(12), SOUNDS) is None


async def test_every_speaker_and_the_tvs(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    await setup(HOUSE)
    response = await say(hass)
    assert response == {
        "speakers": ["media_player.kitchen", "media_player.ensuite"],
        # The Kitchen is in a group, and the Ensuite can't group: nothing to sync
        "synced": [],
        "tvs": ["media_player.den_tv"],
        "chime": None,
    }
    assert house["spoken"] == ["Dinner is ready"]
    played = house["announce"][0].data
    assert played["url"] == SPEECH
    # The integration's chime on the speakers too, in place of Music Assistant's
    assert played["use_pre_announce"] is True and played["announce_volume"] == 75
    assert played["pre_announce_url"] == "https://ha.example/sounds/chime.wav"
    # The TV plays the integration's chime, then the message, as announcements
    assert [c.data["media_content_id"] for c in house["tv"]] == [
        "https://ha.example/sounds/chime.wav",
        SPEECH,
    ]
    assert all(c.data["announce"] is True for c in house["tv"])


async def test_a_groups_member_gets_it_too(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    """The Library follows the Kitchen: sent only to the Kitchen, a Sonos played it
    there alone (a native announcement is that speaker's), so the Library is sent it."""
    freezer.move_to(at(12))
    await setup(HOUSE)
    response = await say(
        hass,
        speakers=["media_player.library", "media_player.kitchen", "Library"],
        tvs=False,
    )
    assert response["speakers"] == ["media_player.library", "media_player.kitchen"]
    assert house["announce"][0].data["entity_id"] == [
        "media_player.library",
        "media_player.kitchen",
    ]


async def test_speakers_by_name_and_without_the_tvs(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    await setup(HOUSE)
    response = await say(hass, speakers=["ensuite", "Garage"], tvs=False, volume=40)
    # The Garage is unavailable
    assert response["speakers"] == ["media_player.ensuite"] and response["tvs"] == []
    assert house["tv"] == []


async def test_quiet_at_night_unless_a_person_asked(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(23))
    await setup(HOUSE)
    assert await say(hass) == {"skipped": "quiet_hours"}
    assert house["announce"] == []
    assert (await say(hass, quiet_hours=False))["speakers"]


async def test_quiet_in_bedtime(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    hass.states.async_set("switch.home_bedtime", "on")
    await setup({**HOUSE, "bedtime_entity": "switch.home_bedtime"})
    assert await say(hass) == {"skipped": "quiet_hours"}


async def test_the_holidays_sound_is_the_chime(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12, day=31, month=10))
    await setup(HOUSE)
    response = await say(hass, tvs=False)
    assert response["chime"] == "halloween-owl"
    # Music Assistant plays the holiday's sound in place of its own chime
    played = house["announce"][0].data
    assert played["use_pre_announce"] is True
    assert played["pre_announce_url"] == "https://ha.example/sounds/halloween-owl.mp3"


async def test_in_the_background(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    await setup(HOUSE)
    assert await say(hass, wait=False) == {"started": True}
    await hass.async_block_till_done()
    assert len(house["announce"]) == 1


GROUPING = 524288  # MediaPlayerEntityFeature.GROUPING
REPEAT_SET = 262144  # MediaPlayerEntityFeature.REPEAT_SET


@pytest.fixture
def idle_trio(hass: HomeAssistant, monkeypatch) -> dict:
    """The Hall, Den and Patio, idle and on their own (the Den has a track loaded),
    and the Porch playing; media_player's join, volume and play act like speakers.
    Its tests keep the real clock (no freezer): the waits time out on it."""
    monkeypatch.setattr(module, "SOUNDS", SOUNDS)
    monkeypatch.setattr(sounds, "SOUNDS", SOUNDS)
    monkeypatch.setattr(module, "SYNC_START_TIMEOUT", 0.5)
    monkeypatch.setattr(module, "SYNC_PLAY_TIMEOUT", 0.5)
    monkeypatch.setattr(module, "SYNC_SETTLE", 0.05)
    base = {"mass_player_type": "player", "supported_features": GROUPING}
    hass.states.async_set("media_player.hall", "idle", {**base, "volume_level": 0.2})
    hass.states.async_set(
        "media_player.den",
        "idle",
        {**base, "volume_level": 0.4, "media_title": "A loaded track"},
    )
    hass.states.async_set("media_player.patio", "idle", {**base, "volume_level": 0.3})
    hass.states.async_set("media_player.porch", "playing", {**base})
    hass.states.async_set("tts.house", "unknown")
    calls: list[tuple[str, dict]] = []
    joins = {"work": True}

    def set_attr(entity_id: str, state: str | None = None, **attrs) -> None:
        current = hass.states.get(entity_id)
        hass.states.async_set(
            entity_id, state or current.state, {**current.attributes, **attrs}
        )

    async def handle(call) -> None:
        calls.append((call.service, dict(call.data)))
        entity = call.data["entity_id"]
        if call.service == "join" and joins["work"]:
            group = [entity, *call.data["group_members"]]
            for member in group:
                set_attr(member, group_members=group)
        elif call.service == "unjoin":
            # It leaves its group: the rest drop it (a group of one is no group)
            group = list(hass.states.get(entity).attributes.get("group_members") or [])
            set_attr(entity, group_members=[])
            rest = [m for m in group if m != entity]
            for member in rest:
                set_attr(member, group_members=rest if len(rest) > 1 else [])
        elif call.service == "repeat_set":
            set_attr(entity, repeat=call.data["repeat"])
        elif call.service == "play_media" and call.domain == "music_assistant":
            # The chime, a moment's stop, then the message
            set_attr(entity, "playing")
            hass.loop.call_later(0.03, lambda: set_attr(entity, "idle"))
            hass.loop.call_later(0.04, lambda: set_attr(entity, "playing"))
            hass.loop.call_later(0.1, lambda: set_attr(entity, "idle"))

    hass.services.async_register("music_assistant", "play_media", handle)
    for service in (
        "join",
        "unjoin",
        "volume_set",
        "media_stop",
        "clear_playlist",
        "repeat_set",
    ):
        hass.services.async_register("media_player", service, handle)
    return {
        "calls": calls,
        "joins": joins,
        "announce": async_mock_service(hass, "music_assistant", "play_announcement"),
        "spoken": stub_urls(monkeypatch),
    }


TRIO = ["media_player.hall", "media_player.den", "media_player.patio"]


def test_sync_plan_leaves_out_the_playing_and_the_grouped(
    hass: HomeAssistant, idle_trio
) -> None:
    # The Den has a track loaded, so the Hall (nothing loaded) leads
    assert module.sync_plan(hass, [*TRIO, "media_player.porch"]) == (
        "media_player.hall",
        ["media_player.den", "media_player.patio"],
    )
    # One idle speaker: nothing to sync
    assert module.sync_plan(hass, ["media_player.hall", "media_player.porch"]) is None
    # Every candidate has something loaded: no leader with an empty queue
    assert module.sync_plan(hass, ["media_player.den", "media_player.den"]) is None


async def test_idle_speakers_hear_it_in_sync(
    hass: HomeAssistant, idle_trio, setup
) -> None:
    await setup(HOUSE)
    response = await say(
        hass,
        speakers=[*TRIO, "media_player.porch"],
        tvs=False,
        volume=50,
        quiet_hours=False,
    )
    assert response["synced"] == TRIO
    # The Porch, playing, is announced to on its own (its music ducks and comes back)
    assert [c.data["entity_id"] for c in idle_trio["announce"]] == [
        ["media_player.porch"]
    ]
    services = [service for service, _ in idle_trio["calls"]]
    assert services[0] == "join"
    # The chime and the message queued in one call: a recording added after the
    # chime started was too late (the chime had ended, and the queue with it)
    played = [d for s, d in idle_trio["calls"] if s == "play_media"]
    assert played == [
        {
            "entity_id": "media_player.hall",
            "media_id": ["https://ha.example/sounds/chime.wav", SPEECH],
            "enqueue": "replace",
        }
    ]
    # Not stopped between the chime and the message: stopped once, after both
    services_after_play = services[services.index("play_media") :]
    assert services_after_play.count("media_stop") == 1
    # Set to the message's volume, then each put back to its own
    volumes = [
        (d["entity_id"], d["volume_level"])
        for s, d in idle_trio["calls"]
        if s == "volume_set"
    ]
    assert volumes[:3] == [(s, 0.5) for s in TRIO]
    assert sorted(volumes[3:]) == sorted(
        [
            ("media_player.hall", 0.2),
            ("media_player.den", 0.4),
            ("media_player.patio", 0.3),
        ]
    )
    # The message out of the leader's queue, and the group split
    assert "clear_playlist" in services
    for speaker in TRIO:
        assert hass.states.get(speaker).attributes["group_members"] == []


async def test_a_leader_set_to_repeat_plays_the_message_once(
    hass: HomeAssistant, idle_trio, setup
) -> None:
    """The group plays the leader's queue: repeat on, the message would loop
    (it did, on the Hallway, until someone paused it). Off for the message,
    then back."""
    hall = hass.states.get("media_player.hall")
    hass.states.async_set(
        "media_player.hall",
        "idle",
        {
            **hall.attributes,
            "repeat": "all",
            "supported_features": GROUPING | REPEAT_SET,
        },
    )
    await setup(HOUSE)
    response = await say(hass, speakers=TRIO, tvs=False, quiet_hours=False)
    assert response["synced"] == TRIO
    services = [s for s, _ in idle_trio["calls"]]
    repeats = [
        (d["entity_id"], d["repeat"])
        for s, d in idle_trio["calls"]
        if s == "repeat_set"
    ]
    assert repeats == [("media_player.hall", "off"), ("media_player.hall", "all")]
    # Off before anything plays, back once the queue is cleared
    first, last = (i for i, s in enumerate(services) if s == "repeat_set")
    assert first < services.index("play_media")
    assert last > services.index("clear_playlist")
    assert hass.states.get("media_player.hall").attributes["repeat"] == "all"


async def test_repeat_left_alone_when_off(
    hass: HomeAssistant, idle_trio, setup
) -> None:
    hall = hass.states.get("media_player.hall")
    hass.states.async_set(
        "media_player.hall",
        "idle",
        {
            **hall.attributes,
            "repeat": "off",
            "supported_features": GROUPING | REPEAT_SET,
        },
    )
    await setup(HOUSE)
    await say(hass, speakers=TRIO, tvs=False, quiet_hours=False)
    assert not any(s == "repeat_set" for s, _ in idle_trio["calls"])


async def test_a_group_that_never_forms_is_announced_to_one_by_one(
    hass: HomeAssistant, idle_trio, setup, monkeypatch
) -> None:
    monkeypatch.setattr(module, "SYNC_JOIN_TIMEOUT", 0.2)
    idle_trio["joins"]["work"] = False
    await setup(HOUSE)
    response = await say(hass, speakers=TRIO, tvs=False, quiet_hours=False)
    assert response["synced"] == []
    assert [c.data["entity_id"] for c in idle_trio["announce"]] == [TRIO]
    assert not any(s == "play_media" for s, _ in idle_trio["calls"])
    # Still tidied up after
    assert any(s == "unjoin" for s, _ in idle_trio["calls"])


async def test_sync_off_announces_as_before(
    hass: HomeAssistant, idle_trio, setup
) -> None:
    await setup(HOUSE)
    response = await say(hass, speakers=TRIO, tvs=False, sync=False, quiet_hours=False)
    assert response["synced"] == []
    assert idle_trio["calls"] == []
    assert [c.data["entity_id"] for c in idle_trio["announce"]] == [TRIO]


async def test_a_voice_clip_and_only_the_tvs_asked_for(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    er.async_get(hass).async_get_or_create(
        "media_player", "googletv", "tv2", suggested_object_id="loft_tv"
    )
    hass.states.async_set("media_player.loft_tv", "on")
    await setup(HOUSE)
    response = await hass.services.async_call(
        "raineworks_dashboards",
        "announce",
        {
            "url": "https://ha.example/clips/one.wav",
            "speakers": ["media_player.ensuite"],
            "tvs": ["media_player.loft_tv"],
        },
        blocking=True,
        return_response=True,
    )
    # No speech made for a clip, and only the Loft's TV (the Den's is on too)
    assert house["spoken"] == []
    assert response["tvs"] == ["media_player.loft_tv"]
    assert house["announce"][0].data["url"] == "https://ha.example/clips/one.wav"
    assert house["tv"][0].data["entity_id"] == ["media_player.loft_tv"]
    assert (
        house["tv"][-1].data["media_content_id"] == "https://ha.example/clips/one.wav"
    )


async def test_a_message_or_a_clip_is_needed(hass: HomeAssistant, house, setup) -> None:
    await setup(HOUSE)
    with pytest.raises(vol.Invalid):
        await hass.services.async_call(
            "raineworks_dashboards", "announce", {"speakers": ["x"]}, blocking=True
        )


async def test_named_tvs_alone_leave_the_house_speakers_out(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    await setup(HOUSE)
    response = await say(hass, tvs=["media_player.den_tv"])
    assert response["speakers"] == [] and response["tvs"] == ["media_player.den_tv"]
    assert house["announce"] == []


def test_the_plain_chime_is_a_short_wav() -> None:
    data = sounds.chime_wav()
    assert data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    with wave.open(io.BytesIO(data)) as wav:
        seconds = wav.getnframes() / wav.getframerate()
    assert 1 < seconds < 2


async def test_the_chimes_are_served_by_signed_url_only(
    hass: HomeAssistant, house, setup, hass_client_no_auth, hass_client, tmp_path
) -> None:
    await setup(HOUSE)
    anyone = await hass_client_no_auth()
    # No token, no signature: nothing
    assert (await anyone.get(f"{sounds.SOUNDS_URL}/{sounds.CHIME}")).status == 401
    signed = await hass_client()
    response = await signed.get(f"{sounds.SOUNDS_URL}/{sounds.CHIME}")
    assert response.status == 200 and response.content_type == "audio/wav"
    assert (await response.read()) == sounds.chime_wav()
    response = await signed.get(f"{sounds.SOUNDS_URL}/halloween-owl.mp3")
    assert response.status == 200 and response.content_type == "audio/mpeg"
    # Only the sounds' own names: no other file in or out of the folder
    # (Home Assistant's own filter turns a path that climbs out away first: 400)
    for name in ("..%2Fmanifest.json", "nope.mp3", "chime.mp3x"):
        status = (await signed.get(f"{sounds.SOUNDS_URL}/{name}")).status
        assert status in (400, 404)
