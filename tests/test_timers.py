"""The house's timers: kept through restarts, and announced as they finish."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

from freezegun.api import FrozenDateTimeFactory
from homeassistant.components.timer_list import TimerItem, TimerStatus
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er, intent
from homeassistant.setup import async_setup_component
from homeassistant.util import dt as dt_util
import pytest
from pytest_homeassistant.common import (
    async_fire_time_changed,
    mock_restore_cache_with_extra_data,
)

from custom_components.raineworks_dashboards.const import DOMAIN
from custom_components.raineworks_dashboards.timer_list import done_message

LIST = "timer_list.house_timers"
SPEAKER = "media_player.kitchen"
HOUSE = {"house": {"announce_speaker": SPEAKER}}


async def call(hass: HomeAssistant, service: str, **data: Any) -> Any:
    """A timer_list action on the house's list."""
    return await hass.services.async_call(
        "timer_list",
        service,
        {"entity_id": LIST, **data},
        blocking=True,
        return_response=service in ("create_timer", "get_timers"),
    )


async def timers(hass: HomeAssistant) -> list[dict[str, Any]]:
    """The list's timers, as the action gives them."""
    return (await call(hass, "get_timers"))[LIST]["timers"]


async def create(hass: HomeAssistant, minutes: int, **data: Any) -> str:
    """Start a timer; its id."""
    answer = await call(hass, "create_timer", duration={"minutes": minutes}, **data)
    return answer[LIST]["timer_id"]


async def pass_time(
    hass: HomeAssistant, freezer: FrozenDateTimeFactory, **delta: float
) -> None:
    """Let time go by."""
    freezer.tick(timedelta(**delta))
    async_fire_time_changed(hass)
    await hass.async_block_till_done(wait_background_tasks=True)


@pytest.fixture
def said(monkeypatch: pytest.MonkeyPatch) -> list[dict[str, Any]]:
    """What the integration announces."""
    calls: list[dict[str, Any]] = []

    async def announce(_self: Any, data: dict[str, Any]) -> dict[str, Any]:
        calls.append(data)
        return {"speakers": data["speakers"]}

    monkeypatch.setattr(
        "custom_components.raineworks_dashboards.announce.Announcer.announce", announce
    )
    return calls


async def test_several_at_once_each_announced(
    hass: HomeAssistant, setup, said: list, freezer: FrozenDateTimeFactory
) -> None:
    """Two run side by side; pausing one doesn't hold the other."""
    await setup(HOUSE)
    pasta = await create(hass, 10, name="Pasta")
    await create(hass, 5)
    assert hass.states.get(LIST).state == "2"
    await call(hass, "pause_timer", timer_id=pasta)
    assert hass.states.get(LIST).state == "1"

    await pass_time(hass, freezer, minutes=5, seconds=1)
    assert [s["message"] for s in said] == ["Your 5 minute timer is done."]
    # A person set it: heard in quiet hours, on the one speaker, never the TVs
    assert said[0]["speakers"] == [SPEAKER]
    assert said[0]["quiet_hours"] is False
    assert said[0]["tvs"] is False

    await call(hass, "unpause_timer", timer_id=pasta)
    await pass_time(hass, freezer, minutes=9)
    assert len(said) == 1
    await pass_time(hass, freezer, minutes=1, seconds=1)
    assert said[1]["message"] == "Your Pasta timer is done."


async def test_cancelled_says_nothing(
    hass: HomeAssistant, setup, said: list, freezer: FrozenDateTimeFactory
) -> None:
    """A cancelled timer never finishes."""
    await setup(HOUSE)
    await call(hass, "cancel_timer", timer_id=await create(hass, 1))
    await pass_time(hass, freezer, minutes=2)
    assert said == []


async def test_without_a_speaker_the_panels_know(
    hass: HomeAssistant, setup, said: list, freezer: FrozenDateTimeFactory
) -> None:
    """No announcing speaker: nothing's said, and the state tells the panels so."""
    await setup()
    assert hass.states.get(LIST).attributes["announce_speaker"] is None
    await create(hass, 1)
    await pass_time(hass, freezer, minutes=2)
    assert said == []
    assert (await timers(hass))[0]["status"] == "finished"


async def test_a_failed_announcement_is_logged(
    hass: HomeAssistant,
    setup,
    freezer: FrozenDateTimeFactory,
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    """A speaker that fails doesn't take the list with it."""

    async def fails(_self: Any, _data: dict[str, Any]) -> dict[str, Any]:
        raise RuntimeError("speaker")

    monkeypatch.setattr(
        "custom_components.raineworks_dashboards.announce.Announcer.announce", fails
    )
    await setup(HOUSE)
    await create(hass, 1)
    await pass_time(hass, freezer, minutes=2)
    assert "Couldn't announce a finished timer" in caplog.text
    await create(hass, 1)
    assert hass.states.get(LIST).state == "1"


async def test_kept_through_a_reload(
    hass: HomeAssistant, setup, said: list, freezer: FrozenDateTimeFactory
) -> None:
    """Saving the options reloads the integration: the timers run on."""
    entry = await setup(HOUSE)
    await create(hass, 10, name="Pasta")
    paused = await create(hass, 20)
    await pass_time(hass, freezer, minutes=2)
    await call(hass, "pause_timer", timer_id=paused)
    before = await timers(hass)

    await hass.config_entries.async_reload(entry.entry_id)
    await hass.async_block_till_done()
    assert await timers(hass) == before
    assert [t["remaining"] for t in before] == [480, 1080]

    await pass_time(hass, freezer, minutes=8, seconds=1)
    assert [s["message"] for s in said] == ["Your Pasta timer is done."]


async def test_ended_while_home_assistant_was_down(
    hass: HomeAssistant, setup, said: list
) -> None:
    """Just ended: announced once it's back. Long ago: only shown as finished."""
    now = dt_util.utcnow()

    def kept(timer_id: str, ended: timedelta) -> dict[str, Any]:
        return TimerItem(
            timer_id=timer_id,
            name=timer_id,
            status=TimerStatus.ACTIVE,
            created_duration=timedelta(minutes=5),
            created_at=now - timedelta(minutes=5) - ended,
            finishes_at=now - ended,
        ).as_dict(now)

    stored = [
        kept("soup", timedelta(minutes=1)),
        kept("bread", timedelta(hours=3)),
        {"timer_id": "broken"},
    ]
    mock_restore_cache_with_extra_data(hass, [(State(LIST, "2"), {"timers": stored})])
    await setup(HOUSE)
    await hass.async_block_till_done(wait_background_tasks=True)
    assert [s["message"] for s in said] == ["Your soup timer is done."]
    assert {t["timer_id"]: t["status"] for t in await timers(hass)} == {
        "soup": "finished",
        "bread": "finished",
    }


async def test_a_voice_timer_from_the_dashboards(hass: HomeAssistant, setup) -> None:
    """Assist, given the list's device, starts its timer here."""
    assert await async_setup_component(hass, "homeassistant", {})
    assert await async_setup_component(hass, "intent", {})
    await setup()
    device_id = er.async_get(hass).async_get(LIST).device_id
    await intent.async_handle(
        hass,
        DOMAIN,
        "HassStartTimer",
        {"minutes": {"value": 7}, "name": {"value": "tea"}},
        device_id=device_id,
    )
    [timer] = await timers(hass)
    assert (timer["name"], timer["created_duration"]) == ("tea", 420)


@pytest.mark.parametrize(
    ("name", "seconds", "says"),
    [
        ("pasta", 60, "Your pasta timer is done."),
        ("Egg timer", 60, "Your Egg timer is done."),
        (None, 5400, "Your 90 minute timer is done."),
        (" ", 7200, "Your 2 hour timer is done."),
        (None, 90, "Your 90 second timer is done."),
    ],
)
def test_done_message(name: str | None, seconds: int, says: str) -> None:
    """By name, else by the length it was started with."""
    timer = TimerItem(
        timer_id="t",
        name=name,
        status=TimerStatus.FINISHED,
        created_duration=timedelta(seconds=seconds),
        created_at=dt_util.utcnow(),
    )
    assert done_message(timer) == says
