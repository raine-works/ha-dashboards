"""Announcements on the speakers and TVs, in the house's voice, keeping quiet hours.

Any media player: one that announces gets Home Assistant's play_media with
announce, idle ones that group hear it in sync, and any other gets ours (its
volume and track put back). The chime and the message are one file.
"""

import asyncio
from datetime import datetime, time
import io
from pathlib import Path
import shutil
import wave

from freezegun.api import FrozenDateTimeFactory
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
from homeassistant.util import dt as dt_util
import pytest
from pytest_homeassistant_custom_component.common import async_mock_service
import voluptuous as vol

from custom_components.raineworks_dashboards import (
    announce as module,
    clips,
    sounds,
    speech as speech_module,
)
from custom_components.raineworks_dashboards.announce import chime_sound, in_quiet_hours

SOUNDS = Path(__file__).parent.parent / "packages/ui/src/components/holiday/sounds"
HOUSE = {
    "house": {
        "announce_speakers": ["media_player.kitchen", "media_player.ensuite"],
        "tts": {"engine": "tts.house", "voice": "eve"},
    }
}
HAS_FFMPEG = shutil.which("ffmpeg") is not None

# MediaPlayerEntityFeature's
SEEK = 2
VOLUME_SET = 4
PLAY_MEDIA = 512
REPEAT_SET = 262144
GROUPING = 524288
ANNOUNCE = 1048576

# The chime and the message, joined (message_audio, stubbed)
MESSAGE = "https://ha.example/api/raineworks_dashboards/clips/joined.mp3"
SPEECH = "https://ha.example/api/tts_proxy/abc.mp3"


def at(hour: int, day: int = 1, month: int = 8) -> datetime:
    return datetime(2026, month, day, hour, tzinfo=dt_util.get_default_time_zone())


def stub_audio(monkeypatch, joined: bool = True) -> dict:
    """message_audio stubbed: what it was asked for, and MESSAGE (or None, as
    when it can't join them); speech_url too (the fallback)."""
    made: dict = {"asked": [], "spoken": []}

    async def message_audio(self, data, sound):
        made["asked"].append(
            {"message": data.get("message"), "url": data.get("url"), "sound": sound}
        )
        return ("joined.mp3", 3.0) if joined else None

    async def speech_url(self, message: str, cache: bool) -> str:
        made["spoken"].append(message)
        return SPEECH

    monkeypatch.setattr(module.Announcer, "message_audio", message_audio)
    monkeypatch.setattr(module.Announcer, "clip_link", lambda self, name: MESSAGE)
    monkeypatch.setattr(module.Announcer, "speech_url", speech_url)
    return made


@pytest.fixture
def house(hass: HomeAssistant, monkeypatch) -> dict:
    """Two speakers that announce (the Library following the Kitchen), the
    Ensuite, the Garage unavailable, and a TV that's on."""
    monkeypatch.setattr(module, "SOUNDS", SOUNDS)
    monkeypatch.setattr(sounds, "SOUNDS", SOUNDS)
    speaker = {"supported_features": ANNOUNCE | PLAY_MEDIA}
    hass.states.async_set(
        "media_player.kitchen",
        "idle",
        {
            **speaker,
            "friendly_name": "Kitchen",
            "group_members": ["media_player.kitchen", "media_player.library"],
            # Its queue holds a track: the group gets announcements, not group play
            "media_title": "A loaded track",
        },
    )
    hass.states.async_set(
        "media_player.library",
        "idle",
        {
            **speaker,
            "friendly_name": "Library",
            "group_members": ["media_player.kitchen", "media_player.library"],
        },
    )
    hass.states.async_set(
        "media_player.ensuite", "idle", {**speaker, "friendly_name": "Ensuite"}
    )
    hass.states.async_set(
        "media_player.garage", "unavailable", {**speaker, "friendly_name": "Garage"}
    )
    er.async_get(hass).async_get_or_create(
        "media_player", "googletv", "tv", suggested_object_id="den_tv"
    )
    hass.states.async_set("media_player.den_tv", "playing", speaker)
    hass.states.async_set("tts.house", "unknown")
    return {
        "audio": stub_audio(monkeypatch),
        "play": async_mock_service(hass, "media_player", "play_media"),
    }


def on(calls, entity: str) -> list[dict]:
    """The play_media calls that reached `entity`."""
    found = []
    for call in calls:
        ids = call.data["entity_id"]
        if entity in (ids if isinstance(ids, list) else [ids]):
            found.append(call.data)
    return found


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
        # The speakers asked for alone: the Library follows the Kitchen, but
        # wasn't asked for
        "speakers": ["media_player.kitchen", "media_player.ensuite"],
        "synced": [],
        "tvs": ["media_player.den_tv"],
        "unsupported": [],
        "chime": None,
    }
    # One file: the usual chime, then the message
    assert house["audio"]["asked"] == [
        {"message": "Dinner is ready", "url": None, "sound": None}
    ]
    # Each speaker announces: Home Assistant's own announcement, at the message's
    # volume (Music Assistant's field, then Sonos's)
    speakers = on(house["play"], "media_player.kitchen")
    assert speakers == [
        {
            "entity_id": ["media_player.kitchen", "media_player.ensuite"],
            "media_content_id": MESSAGE,
            "media_content_type": "music",
            "announce": True,
            # Music Assistant's own chime off: ours is in the file
            "extra": {"announce_volume": 75, "volume": 75, "use_pre_announce": False},
        }
    ]
    # The TV plays it over what's on, at its own volume
    tv = on(house["play"], "media_player.den_tv")
    assert len(tv) == 1 and tv[0]["media_content_id"] == MESSAGE
    assert tv[0]["announce"] is True and "extra" not in tv[0]


async def test_only_the_speakers_asked_for_hear_it(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    """The Library follows the Kitchen: sent to one of them, only that one hears
    it, never the rest of its group; sent to both, both, once each, the leader
    first."""
    freezer.move_to(at(12))
    await setup(HOUSE)
    for asked, heard in (
        (["media_player.library"], ["media_player.library"]),
        (["media_player.kitchen"], ["media_player.kitchen"]),
        (
            ["Library", "media_player.kitchen"],
            ["media_player.kitchen", "media_player.library"],
        ),
    ):
        house["play"].clear()
        response = await say(hass, speakers=asked, tvs=False)
        assert response["speakers"] == heard
        assert [call.data["entity_id"] for call in house["play"]] == [heard]


async def test_speakers_by_name_and_without_the_tvs(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    await setup(HOUSE)
    response = await say(hass, speakers=["ensuite", "Garage"], tvs=False, volume=40)
    # The Garage is unavailable
    assert response["speakers"] == ["media_player.ensuite"] and response["tvs"] == []
    assert on(house["play"], "media_player.den_tv") == []


async def test_a_name_two_players_share_is_music_assistants(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    """Music Assistant wraps a speaker in a player of its own, by the same name:
    that one, once, never both."""
    freezer.move_to(at(12))
    hass.states.async_set(
        "media_player.patio_sonos",
        "idle",
        {"friendly_name": "Patio", "supported_features": ANNOUNCE},
    )
    hass.states.async_set(
        "media_player.patio",
        "idle",
        {
            "friendly_name": "Patio",
            "mass_player_type": "player",
            "supported_features": ANNOUNCE,
        },
    )
    await setup(HOUSE)
    response = await say(hass, speakers=["patio"], tvs=False)
    assert response["speakers"] == ["media_player.patio"]


async def test_quiet_at_night_unless_a_person_asked(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(23))
    await setup(HOUSE)
    assert await say(hass) == {"skipped": "quiet_hours"}
    assert house["play"] == []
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
    assert house["audio"]["asked"][0]["sound"] == SOUNDS / "halloween-owl.mp3"


async def test_in_the_background(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    await setup(HOUSE)
    # Who hears it now; the playing after
    assert await say(hass, wait=False) == {
        "started": True,
        "speakers": ["media_player.kitchen", "media_player.ensuite"],
        "tvs": ["media_player.den_tv"],
        "unsupported": [],
    }
    # A background task: Home Assistant doesn't wait for it to be done
    await hass.async_block_till_done(wait_background_tasks=True)
    assert len(house["play"]) == 2


async def test_the_message_alone_when_the_chime_cant_be_joined(
    hass: HomeAssistant, house, setup, monkeypatch, freezer: FrozenDateTimeFactory
) -> None:
    """No ffmpeg, the speech failing to join: the message still goes out, its
    speech by URL, without the chime."""
    freezer.move_to(at(12))
    audio = stub_audio(monkeypatch, joined=False)
    await setup(HOUSE)
    await say(hass, tvs=False)
    assert audio["spoken"] == ["Dinner is ready"]
    assert house["play"][0].data["media_content_id"] == SPEECH


async def test_a_voice_clip_and_only_the_tvs_asked_for(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    er.async_get(hass).async_get_or_create(
        "media_player", "googletv", "tv2", suggested_object_id="loft_tv"
    )
    hass.states.async_set(
        "media_player.loft_tv", "on", {"supported_features": ANNOUNCE}
    )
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
    # The clip joined to the chime, and only the Loft's TV (the Den's is on too)
    assert house["audio"]["asked"][0]["url"] == "https://ha.example/clips/one.wav"
    assert house["audio"]["spoken"] == []
    assert response["tvs"] == ["media_player.loft_tv"]
    assert on(house["play"], "media_player.den_tv") == []
    assert on(house["play"], "media_player.loft_tv")[0]["media_content_id"] == MESSAGE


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
    assert on(house["play"], "media_player.kitchen") == []


@pytest.fixture
def players(hass: HomeAssistant, monkeypatch) -> dict:
    """Speakers that act like speakers: media_player's join, volume, play, stop
    and seek change their state as a real one's would. A message plays for a
    moment and ends. Their tests keep the real clock (no freezer): the waits
    time out on it."""
    monkeypatch.setattr(module, "SYNC_START_TIMEOUT", 0.5)
    monkeypatch.setattr(module, "SYNC_PLAY_TIMEOUT", 0.5)
    monkeypatch.setattr(module, "SYNC_SETTLE", 0.05)
    monkeypatch.setattr(module, "PLAY_MARGIN", 0.5)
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
        elif call.service == "volume_set":
            set_attr(entity, volume_level=call.data["volume_level"])
        elif call.service == "media_stop":
            set_attr(entity, "idle")
        elif call.service == "play_media":
            content = call.data["media_content_id"]
            set_attr(entity, "playing", media_content_id=content, media_position=0)
            if content in (MESSAGE, SPEECH):
                # A moment's stop while it loads, then the message, then the end
                hass.loop.call_later(0.03, lambda: set_attr(entity, "idle"))
                hass.loop.call_later(0.04, lambda: set_attr(entity, "playing"))
                hass.loop.call_later(0.1, lambda: set_attr(entity, "idle"))
        elif call.service == "media_seek":
            set_attr(entity, media_position=call.data["seek_position"])

    for service in (
        "join",
        "unjoin",
        "volume_set",
        "play_media",
        "media_stop",
        "media_seek",
        "clear_playlist",
        "repeat_set",
    ):
        hass.services.async_register("media_player", service, handle)
    return {"calls": calls, "joins": joins, "audio": stub_audio(monkeypatch)}


def made(calls, service: str) -> list[dict]:
    return [data for name, data in calls if name == service]


@pytest.fixture
def idle_trio(hass: HomeAssistant, players) -> dict:
    """The Hall, Den and Patio, idle and on their own (the Den has a track
    loaded), and the Porch playing; all of them announce and can group."""
    base = {"supported_features": GROUPING | PLAY_MEDIA | VOLUME_SET | ANNOUNCE}
    hass.states.async_set("media_player.hall", "idle", {**base, "volume_level": 0.2})
    hass.states.async_set(
        "media_player.den",
        "idle",
        {**base, "volume_level": 0.4, "media_title": "A loaded track"},
    )
    hass.states.async_set("media_player.patio", "idle", {**base, "volume_level": 0.3})
    hass.states.async_set(
        "media_player.porch",
        "playing",
        base,
    )
    return players


TRIO = ["media_player.hall", "media_player.den", "media_player.patio"]


@pytest.fixture
def a_group(hass: HomeAssistant, idle_trio) -> dict:
    """The Hall leading the Den and the Patio, a group, idle with nothing queued."""
    for speaker in TRIO:
        state = hass.states.get(speaker)
        hass.states.async_set(
            speaker,
            "idle",
            {**state.attributes, "group_members": TRIO, "media_title": None},
        )
    return idle_trio


def test_a_unit_is_the_speakers_asked_for_of_one_group(
    hass: HomeAssistant, a_group
) -> None:
    hall, den, patio, porch = (*TRIO, "media_player.porch")
    # One of a group: that speaker alone, never the rest of its group
    assert module.group_units(hass, [den, porch]) == [[den], [porch]]
    # Several of one group: together, in the group's order, once
    assert module.group_units(hass, [patio, hall, porch]) == [[hall, patio], [porch]]
    assert module.group_units(hass, [patio, den, hall, den]) == [TRIO]
    # Only a whole group asked for plays as the group: played on the leader,
    # every member would hear it
    assert module.plays_as_group(hass, TRIO)
    assert not module.plays_as_group(hass, [hall, patio])
    assert not module.plays_as_group(hass, [den, patio])
    assert not module.plays_as_group(hass, [porch])


async def test_a_group_plays_it_as_the_group(
    hass: HomeAssistant, a_group, setup
) -> None:
    """Every speaker of a group asked for: the group plays it as the group, in
    sync, with no grouping first and no split after; its volumes and the
    leader's queue are put back."""
    await setup(HOUSE)
    response = await say(
        hass,
        speakers=["media_player.den", "media_player.patio", "media_player.hall"],
        tvs=False,
        volume=50,
        quiet_hours=False,
    )
    assert response["speakers"] == TRIO and response["synced"] == TRIO
    calls = a_group["calls"]
    services = [s for s, _ in calls]
    assert "join" not in services and "unjoin" not in services
    played = made(calls, "play_media")
    assert played == [
        {
            "entity_id": "media_player.hall",
            "media_content_id": MESSAGE,
            "media_content_type": "music",
        }
    ]
    volumes = [(d["entity_id"], d["volume_level"]) for d in made(calls, "volume_set")]
    assert volumes[:3] == [(s, 0.5) for s in TRIO]
    assert sorted(volumes[3:]) == sorted(
        [
            ("media_player.hall", 0.2),
            ("media_player.den", 0.4),
            ("media_player.patio", 0.3),
        ]
    )
    assert "clear_playlist" in services
    for speaker in TRIO:
        assert hass.states.get(speaker).attributes["group_members"] == TRIO


async def test_part_of_a_group_gets_announcements_on_those_alone(
    hass: HomeAssistant, a_group, setup
) -> None:
    """Some of an idle group: an announcement on each speaker asked for, never
    the group's play (the speakers not asked for would hear it too)."""
    await setup(HOUSE)
    response = await say(
        hass,
        speakers=["media_player.patio", "media_player.hall"],
        tvs=False,
        quiet_hours=False,
    )
    assert response["speakers"] == ["media_player.hall", "media_player.patio"]
    assert response["synced"] == []
    played = made(a_group["calls"], "play_media")
    assert [p["entity_id"] for p in played] == [
        ["media_player.hall", "media_player.patio"]
    ]
    assert played[0]["announce"] is True
    assert made(a_group["calls"], "volume_set") == []


async def test_a_playing_group_gets_announcements(
    hass: HomeAssistant, a_group, setup
) -> None:
    """Its music lowered and brought back on each speaker: never replaced."""
    hall = hass.states.get("media_player.hall")
    hass.states.async_set("media_player.hall", "playing", hall.attributes)
    await setup(HOUSE)
    response = await say(hass, speakers=TRIO, tvs=False, quiet_hours=False)
    assert response["synced"] == []
    played = made(a_group["calls"], "play_media")
    assert [p["entity_id"] for p in played] == [TRIO]
    assert played[0]["announce"] is True
    assert made(a_group["calls"], "volume_set") == []


async def test_speakers_on_their_own_start_together(
    hass: HomeAssistant, idle_trio, setup
) -> None:
    """No grouping and no waiting: one announcement for all of them at once."""
    await setup(HOUSE)
    response = await say(hass, speakers=TRIO, tvs=False, quiet_hours=False)
    assert response["synced"] == []
    services = [s for s, _ in idle_trio["calls"]]
    assert "join" not in services
    played = made(idle_trio["calls"], "play_media")
    assert [p["entity_id"] for p in played] == [TRIO]


async def test_a_group_and_the_rest_start_together(
    hass: HomeAssistant, a_group, setup
) -> None:
    """The group gets ready first (its volumes set), then the group and the
    speaker on its own start at the same moment: no announcement goes out
    before the group is ready."""
    await setup(HOUSE)
    await say(
        hass,
        speakers=[*TRIO, "media_player.porch"],
        tvs=False,
        quiet_hours=False,
    )
    services = [
        (s, d["entity_id"])
        for s, d in a_group["calls"]
        if s in ("volume_set", "play_media")
    ]
    first_play = next(i for i, (s, _) in enumerate(services) if s == "play_media")
    readied = [i for i, (s, _) in enumerate(services) if s == "volume_set"][:3]
    assert max(readied) < first_play
    plays = [e for s, e in services if s == "play_media"]
    assert sorted(map(str, plays)) == sorted(
        map(str, ["media_player.hall", ["media_player.porch"]])
    )


async def test_a_leader_set_to_repeat_plays_the_message_once(
    hass: HomeAssistant, a_group, setup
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
            "supported_features": hall.attributes["supported_features"] | REPEAT_SET,
        },
    )
    await setup(HOUSE)
    await say(hass, speakers=TRIO, tvs=False, quiet_hours=False)
    services = [s for s, _ in a_group["calls"]]
    repeats = [
        (d["entity_id"], d["repeat"]) for d in made(a_group["calls"], "repeat_set")
    ]
    assert repeats == [("media_player.hall", "off"), ("media_player.hall", "all")]
    first, last = (i for i, s in enumerate(services) if s == "repeat_set")
    assert first < services.index("play_media")
    assert last > services.index("clear_playlist")


async def test_a_group_that_never_starts_gets_announcements(
    hass: HomeAssistant, a_group, setup, monkeypatch
) -> None:
    """A slow group isn't taken as finished: each of its speakers gets an
    announcement instead."""
    monkeypatch.setattr(module, "SYNC_START_TIMEOUT", 0.1)

    async def silent(call) -> None:
        a_group["calls"].append((call.service, dict(call.data)))

    hass.services.async_register("media_player", "play_media", silent)
    await setup(HOUSE)
    response = await say(hass, speakers=TRIO, tvs=False, quiet_hours=False)
    assert response["synced"] == []
    played = made(a_group["calls"], "play_media")
    assert played[-1]["entity_id"] == TRIO and played[-1]["announce"] is True


async def test_a_group_already_busy_gets_announcements_at_once(
    hass: HomeAssistant, a_group, setup
) -> None:
    """A second message while the group is playing the first: announcements on
    its speakers at once, never held up (nor holding up the rest) until the
    first is done."""
    await setup(HOUSE)
    announcer = hass.data["raineworks_dashboards_announcer"]
    lock = announcer.group_locks.setdefault("media_player.hall", asyncio.Lock())
    await lock.acquire()
    try:
        async with asyncio.timeout(2):
            response = await say(hass, speakers=TRIO, tvs=False, quiet_hours=False)
    finally:
        lock.release()
    assert response["synced"] == []
    played = made(a_group["calls"], "play_media")
    assert [p["entity_id"] for p in played] == [TRIO]
    assert played[0]["announce"] is True


async def test_a_group_that_started_playing_meanwhile_gets_announcements(
    hass: HomeAssistant, a_group, setup, monkeypatch
) -> None:
    """Checked again once it's the message's turn: a group that's started
    playing meanwhile is never played over (its music replaced, then cleared)."""
    await setup(HOUSE)
    answers = iter([True, False])
    monkeypatch.setattr(module, "plays_as_group", lambda hass, unit: next(answers))
    response = await say(hass, speakers=TRIO, tvs=False, quiet_hours=False)
    assert response["synced"] == []
    assert made(a_group["calls"], "volume_set") == []
    played = made(a_group["calls"], "play_media")
    assert [p["entity_id"] for p in played] == [TRIO]


async def test_sync_off_gets_each_its_own(hass: HomeAssistant, a_group, setup) -> None:
    await setup(HOUSE)
    response = await say(hass, speakers=TRIO, tvs=False, sync=False, quiet_hours=False)
    assert response["synced"] == []
    played = made(a_group["calls"], "play_media")
    assert [p["entity_id"] for p in played] == [TRIO]


async def test_a_speaker_that_cant_announce_is_left_out(
    hass: HomeAssistant, players, setup
) -> None:
    """Only players that announce are spoken on: any other is named in the
    answer, and alone it's nobody to speak to."""
    hass.states.async_set(
        "media_player.porch", "playing", {"supported_features": PLAY_MEDIA}
    )
    hass.states.async_set(
        "media_player.hall", "playing", {"supported_features": PLAY_MEDIA | ANNOUNCE}
    )
    await setup(HOUSE)
    response = await say(
        hass,
        speakers=["media_player.porch", "media_player.hall"],
        tvs=False,
        quiet_hours=False,
    )
    assert response["speakers"] == ["media_player.hall"]
    assert response["unsupported"] == ["media_player.porch"]
    played = made(players["calls"], "play_media")
    assert [p["entity_id"] for p in played] == [["media_player.hall"]]
    alone = await say(
        hass, speakers=["media_player.porch"], tvs=False, quiet_hours=False
    )
    assert alone == {"skipped": "no_speakers", "unsupported": ["media_player.porch"]}


async def test_a_tv_named_as_a_speaker_hears_it_once(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(12))
    await setup(HOUSE)
    response = await say(
        hass, speakers=["media_player.ensuite", "media_player.den_tv"], tvs=False
    )
    assert response["speakers"] == ["media_player.ensuite"]
    assert response["tvs"] == ["media_player.den_tv"]
    assert len(on(house["play"], "media_player.den_tv")) == 1


async def test_an_empty_message_is_refused(hass: HomeAssistant, house, setup) -> None:
    await setup(HOUSE)
    for message in ("", "   "):
        with pytest.raises(vol.Invalid):
            await say(hass, message=message)


async def test_speech_that_fails_is_skipped(
    hass: HomeAssistant, house, setup, monkeypatch, freezer: FrozenDateTimeFactory
) -> None:
    """Neither the joined file nor the speech alone: skipped, never an error."""
    freezer.move_to(at(12))
    stub_audio(monkeypatch, joined=False)

    async def no_speech(self, message, cache):
        return None

    monkeypatch.setattr(module.Announcer, "speech_url", no_speech)
    await setup(HOUSE)
    assert (await say(hass, tvs=False))["skipped"] == "no_speech"


async def test_not_waiting_still_says_who_hears_it(
    hass: HomeAssistant, house, setup, freezer: FrozenDateTimeFactory
) -> None:
    freezer.move_to(at(23))
    await setup(HOUSE)
    assert await say(hass, wait=False) == {"skipped": "quiet_hours"}


@pytest.fixture
def joining(hass: HomeAssistant, monkeypatch, tmp_path) -> dict:
    """message_audio for real (ffmpeg), the speech stubbed, the clips in tmp_path."""
    monkeypatch.setattr(module, "SOUNDS", SOUNDS)
    monkeypatch.setattr(module, "clips_dir", lambda hass: tmp_path)
    # Home Assistant's own ffmpeg integration isn't installed here
    monkeypatch.setattr(module.speech, "ffmpeg_binary", lambda hass: "ffmpeg")
    hass.states.async_set("tts.house", "unknown")
    said: list[str] = []

    async def speech_audio(self, message, cache):
        said.append(message)
        return "wav", sounds.chime_wav()

    monkeypatch.setattr(module.Announcer, "_speech_audio", speech_audio)
    return {"said": said, "folder": tmp_path}


def data(**extra) -> dict:
    return {"message": "Hello", "chime": True, "cache": False, **extra}


@pytest.mark.skipif(not HAS_FFMPEG, reason="needs ffmpeg")
async def test_the_chime_and_the_message_are_one_file(
    hass: HomeAssistant, joining, setup
) -> None:
    await setup(HOUSE)
    announcer = module.Announcer(hass)
    name, length = await announcer.message_audio(data(), None)
    assert clips.CLIP_NAME.match(name) and name.endswith(".mp3")
    # Signed when it's used, each time
    url = announcer.clip_link(name)
    assert url.startswith("http") and f"{clips.CLIPS_URL}/{name}?authSig=" in url
    assert (joining["folder"] / name).stat().st_size > 1000
    # The chime (about 1.5s), a pause, then the message (stubbed: the chime again)
    assert length and length > 2.5
    alone, short = await announcer.message_audio(data(chime=False), None)
    assert short and short < length
    # A holiday's sound in place of the chime
    _, owl = await announcer.message_audio(data(), SOUNDS / "halloween-owl.mp3")
    assert owl and owl != length
    assert joining["said"] == ["Hello"] * 3


@pytest.mark.skipif(not HAS_FFMPEG, reason="needs ffmpeg")
async def test_one_of_our_clips_is_read_from_its_folder(
    hass: HomeAssistant, joining, setup
) -> None:
    await setup(HOUSE)
    clip = "0123456789abcdef0123456789abcdef.wav"
    (joining["folder"] / clip).write_bytes(sounds.chime_wav())
    made_url, length = await module.Announcer(hass).message_audio(
        data(message=None, url=f"https://ha.example{clips.CLIPS_URL}/{clip}?authSig=x"),
        None,
    )
    assert length and length > 2.5 and joining["said"] == []


@pytest.mark.skipif(not HAS_FFMPEG, reason="needs ffmpeg")
async def test_a_clip_from_elsewhere_is_fetched(
    hass: HomeAssistant, joining, setup, aioclient_mock, monkeypatch
) -> None:
    await setup(HOUSE)
    aioclient_mock.get("https://files.example/hello.wav", content=sounds.chime_wav())
    aioclient_mock.get("https://files.example/missing.wav", status=404)
    announcer = module.Announcer(hass)

    async def public(self, host):
        return host == "files.example"

    monkeypatch.setattr(module.Announcer, "_public", public)
    made_url = await announcer.message_audio(
        data(message=None, url="https://files.example/hello.wav"), None
    )
    assert made_url is not None
    # One that can't be fetched: None, so the caller plays it as it is
    assert (
        await announcer.message_audio(
            data(message=None, url="https://files.example/missing.wav"), None
        )
        is None
    )


async def test_a_clip_is_only_fetched_from_a_public_host(
    hass: HomeAssistant, joining, setup, aioclient_mock
) -> None:
    """Never this network's devices (or a cloud's metadata), never another
    scheme, and never through a redirect."""
    await setup(HOUSE)
    announcer = module.Announcer(hass)
    for url in (
        "http://127.0.0.1/a.wav",
        "http://192.168.1.10/a.wav",
        "http://169.254.169.254/latest/meta-data",
        "http://[::1]/a.wav",
        "ftp://files.example/a.wav",
        "file:///config/secrets.yaml",
    ):
        with pytest.raises(module.HomeAssistantError):
            await announcer._clip_audio(url)
    assert aioclient_mock.call_count == 0


async def test_only_home_assistants_own_address_skips_the_check(
    hass: HomeAssistant, joining, setup, aioclient_mock
) -> None:
    """Home Assistant's own URL is fetched although it's on this network; another
    port on the same machine (an add-on, a router's page) isn't."""
    await hass.config.async_update(internal_url="http://192.168.1.5:8123")
    await setup(HOUSE)
    aioclient_mock.get("http://192.168.1.5:8123/local/hello.wav", content=b"RIFF")
    announcer = module.Announcer(hass)
    ext, data = await announcer._clip_audio("http://192.168.1.5:8123/local/hello.wav")
    assert ext == "wav" and data == b"RIFF"
    for url in ("http://192.168.1.5:9000/a.wav", "https://192.168.1.5:8123/a.wav"):
        with pytest.raises(module.HomeAssistantError):
            await announcer._clip_audio(url)
    assert aioclient_mock.call_count == 1


async def test_a_fetched_clip_is_read_whole_and_capped(
    hass: HomeAssistant, joining, setup, aioclient_mock, monkeypatch
) -> None:
    """All of the body, not the first chunk that arrived; too big refused,
    whether it says so or not; a redirect isn't followed."""

    async def public(self, host):
        return True

    monkeypatch.setattr(module.Announcer, "_public", public)
    monkeypatch.setattr(module, "MAX_FETCH_BYTES", 300 * 1024)
    await setup(HOUSE)
    body = bytes(range(256)) * 1024  # 256 KiB: several chunks
    aioclient_mock.get("https://files.example/long.wav", content=body)
    aioclient_mock.get("https://files.example/huge.wav", content=b"x" * 400 * 1024)
    aioclient_mock.get(
        "https://files.example/moved.wav",
        status=302,
        headers={"Location": "http://127.0.0.1/a.wav"},
    )
    announcer = module.Announcer(hass)
    ext, data = await announcer._clip_audio("https://files.example/long.wav")
    assert ext == "wav" and data == body
    for url in ("https://files.example/huge.wav", "https://files.example/moved.wav"):
        with pytest.raises(module.HomeAssistantError):
            await announcer._clip_audio(url)
    # What the extension tells ffmpeg: audio, never a playlist
    aioclient_mock.get("https://files.example/list.m3u8", content=b"x")
    ext, _ = await announcer._clip_audio("https://files.example/list.m3u8")
    assert ext == "mp3"


async def test_a_join_that_fails_says_none(
    hass: HomeAssistant, joining, setup, monkeypatch
) -> None:
    async def broken(*args, **kwargs):
        raise module.HomeAssistantError("ffmpeg couldn't join the speech")

    monkeypatch.setattr(module.speech, "join", broken)
    monkeypatch.setattr(module.speech, "ffmpeg_binary", lambda hass: "ffmpeg")
    await setup(HOUSE)
    assert await module.Announcer(hass).message_audio(data(), None) is None
    assert list(joining["folder"].iterdir()) == []


async def test_a_joined_message_is_served_as_mp3_by_its_signed_url(
    hass: HomeAssistant, setup, hass_client_no_auth, monkeypatch, tmp_path
) -> None:
    monkeypatch.setattr(clips, "clips_dir", lambda hass: tmp_path)
    await setup(HOUSE)
    name = "0123456789abcdef0123456789abcdef.mp3"
    (tmp_path / name).write_bytes(b"ID3 audio")
    from homeassistant.components.http import auth

    signed = auth.async_sign_path(hass, f"{clips.CLIPS_URL}/{name}", clips.SIGNED_FOR)
    client = await hass_client_no_auth()
    response = await client.get(signed)
    assert response.status == 200 and response.content_type == "audio/mpeg"
    assert (await client.get(f"{clips.CLIPS_URL}/{name}")).status == 401
    assert (await client.get(f"{clips.CLIPS_URL}/{name[:-4]}.ogg")).status in (401, 404)


def test_the_plain_chime_is_a_short_wav() -> None:
    data = sounds.chime_wav()
    assert data[:4] == b"RIFF" and data[8:12] == b"WAVE"
    with wave.open(io.BytesIO(data)) as wav:
        seconds = wav.getnframes() / wav.getframerate()
    assert 1 < seconds < 2


async def test_a_message_too_long_is_refused(hass: HomeAssistant, house, setup) -> None:
    await setup(HOUSE)
    with pytest.raises(vol.Invalid):
        await say(hass, message="x" * (module.MAX_MESSAGE + 1))


def test_a_joined_message_is_cut_at_its_longest() -> None:
    args = speech_module.join_command(
        "ffmpeg", [Path("a.wav")], Path("out.mp3"), "", "", 600
    )
    assert args[args.index("-t") + 1] == "600"
    assert "-t" not in speech_module.join_command(
        "ffmpeg", [Path("a.wav")], Path("out.mp3"), "", ""
    )
