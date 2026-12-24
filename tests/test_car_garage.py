"""A garage door closing on a car that may be running: the stop, and the pushes."""

from homeassistant.core import HomeAssistant, ServiceCall
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
import pytest
from pytest_homeassistant.common import async_mock_service

from custom_components.raineworks_dashboards.car_starts import STOPS, WAKES

from .test_car_starts import (  # noqa: F401
    CLIMATE,
    ENGINE,
    GARAGE,
    LOCK,
    TRACKER,
    add_car,
    call,
    pushes,
    settle,
)
from .test_notify import phones  # noqa: F401

TITLE = "van: check its engine"
STOP = "button.van_remote_stop"
WAKE = "button.van_force_refresh"


def door(hass: HomeAssistant, state: str, entity_id: str = GARAGE) -> None:
    hass.states.async_set(
        entity_id, state, {"device_class": "garage", "friendly_name": "Garage Door"}
    )


async def close(hass: HomeAssistant, entity_id: str = GARAGE) -> None:
    """The door goes from open to closed."""
    for state in ("open", "closing", "closed"):
        door(hass, state, entity_id)
        await hass.async_block_till_done()


async def run(hass: HomeAssistant, *, on: bool = True) -> None:
    """The van says its engine and climate are on (or off)."""
    hass.states.async_set(ENGINE, "on" if on else "off")
    hass.states.async_set(CLIMATE, "auto" if on else "off")
    await hass.async_block_till_done()


def add_button(hass: HomeAssistant, entity_id: str) -> None:
    """A button of the van's, never pressed."""
    van = er.async_get(hass).async_get(CLIMATE)
    key = entity_id.removeprefix("button.van_")
    er.async_get(hass).async_get_or_create(
        "button",
        "kia_uvo",
        f"van_{key}",
        suggested_object_id=f"van_{key}",
        translation_key=key,
        device_id=van.device_id,
    )
    hass.states.async_set(entity_id, "unknown")


def said(pushes: list) -> list[str]:  # noqa: F811
    """What the garage pushes said, in order."""
    return [p.data["message"] for p in pushes if p.data.get("title") == TITLE]


@pytest.fixture
async def garage(hass: HomeAssistant, pushes, setup) -> tuple[list, list]:  # noqa: F811
    """The integration set up; the pushes, and the climates' mode calls."""
    await setup()
    return pushes, async_mock_service(hass, "climate", "set_hvac_mode")


async def test_a_running_car_is_stopped(hass: HomeAssistant, garage) -> None:
    pushes, stops = garage  # noqa: F811
    hass.states.async_set(LOCK, "locked")
    await run(hass)
    await close(hass)
    assert [(stop.data["entity_id"], stop.data["hvac_mode"]) for stop in stops] == [
        (CLIMATE, "off")
    ]
    assert said(pushes) == [
        "Garage Door closed with it home, and it was running when it last reported."
        " Sending it a stop. Unless you know it's off, open the garage: its exhaust is"
        " deadly in a closed one."
    ]
    push = next(p.data for p in pushes if p.data["title"] == TITLE)
    assert push["data"]["channel"] == "Security"
    assert push["data"]["push"] == {"interruption-level": "time-sensitive"}

    await run(hass, on=False)
    assert said(pushes)[1:] == ["Its engine is off now."]
    # Settled: nothing more comes
    await settle(hass, 1000)
    assert len(said(pushes)) == 2
    assert len(stops) == 1


async def test_a_car_that_is_off_is_left_alone(hass: HomeAssistant, garage) -> None:
    pushes, stops = garage  # noqa: F811
    await close(hass)
    for _ in range(4):
        await settle(hass, 700)
    assert (said(pushes), stops) == ([], [])


async def test_a_running_car_away_is_left_alone(hass: HomeAssistant, garage) -> None:
    pushes, stops = garage  # noqa: F811
    hass.states.async_set(TRACKER, "not_home")
    await run(hass)
    await close(hass)
    assert (said(pushes), stops) == ([], [])


async def test_an_unknown_place_counts_as_home(hass: HomeAssistant, garage) -> None:
    hass.states.async_set(TRACKER, "unavailable")
    await run(hass)
    await close(hass)
    assert len(garage[1]) == 1


async def test_a_car_seen_running_after_the_door_closed(
    hass: HomeAssistant, garage
) -> None:
    """One just driven in still read as away, or off."""
    pushes, stops = garage  # noqa: F811
    hass.states.async_set(TRACKER, "not_home")
    await run(hass)
    await close(hass)
    hass.states.async_set(TRACKER, "home")
    await hass.async_block_till_done()
    await settle(hass)
    assert len(stops) == 1
    assert len(said(pushes)) == 1


async def test_a_later_start_is_not_this_closings(hass: HomeAssistant, garage) -> None:
    await close(hass)
    await settle(hass, 700)
    await run(hass)
    await settle(hass)
    assert garage[1] == []


async def test_a_door_opened_again_ends_the_looking(
    hass: HomeAssistant, garage
) -> None:
    await close(hass)
    door(hass, "open")
    await run(hass)
    await settle(hass, 40)
    assert garage[1] == []


async def test_a_start_the_car_has_not_reported(hass: HomeAssistant, garage) -> None:
    """Started from Home Assistant, and still off in what it last said."""
    pushes, stops = garage  # noqa: F811
    door(hass, "open")
    async_mock_service(hass, "climate", "set_temperature")
    await call(
        hass,
        "climate",
        "set_temperature",
        entity_id=CLIMATE,
        temperature=70,
        hvac_mode="auto",
    )
    await close(hass)
    assert len(stops) == 1
    assert "it was started remotely not long ago" in said(pushes)[0]


async def test_one_stopped_since_its_start(hass: HomeAssistant, garage) -> None:
    door(hass, "open")
    async_mock_service(hass, "climate", "set_temperature")
    await call(
        hass,
        "climate",
        "set_temperature",
        entity_id=CLIMATE,
        temperature=70,
        hvac_mode="auto",
    )
    await run(hass)
    await run(hass, on=False)
    await close(hass)
    assert garage[1] == []


async def test_an_unlocked_car_is_never_sent_a_stop(
    hass: HomeAssistant, garage
) -> None:
    pushes, stops = garage  # noqa: F811
    hass.states.async_set(LOCK, "unlocked")
    await run(hass)
    await close(hass)
    await settle(hass, 1000)
    assert stops == []
    assert "someone may be in it: it wasn't sent a stop" in said(pushes)[0]
    assert "still can't tell that its engine is off" in said(pushes)[-1]


async def test_one_driven_off_takes_the_push_back(hass: HomeAssistant, garage) -> None:
    pushes, _ = garage  # noqa: F811
    await run(hass)
    await close(hass)
    hass.states.async_set(TRACKER, "not_home")
    await hass.async_block_till_done()
    assert said(pushes)[-1] == "clear_notification"
    tags = {p.data["data"]["tag"] for p in pushes if p.data["title"] == TITLE}
    assert len(tags) == 1
    await settle(hass, 1000)
    assert said(pushes)[-1] == "clear_notification"


async def test_a_stop_that_fails_is_retried_then_said(
    hass: HomeAssistant, garage
) -> None:
    pushes, _ = garage  # noqa: F811
    tries = []

    async def refuse(call: ServiceCall) -> None:
        tries.append(call)
        raise HomeAssistantError("another action is in progress")

    hass.services.async_register("climate", "set_hvac_mode", refuse)
    await run(hass)
    await close(hass)
    assert len(tries) == 1
    assert len(said(pushes)) == 1
    await settle(hass, 31)
    assert len(tries) == 2
    await settle(hass, 61)
    assert len(tries) == 3
    assert said(pushes)[-1].startswith("Home Assistant couldn't stop it.")


async def test_no_retry_once_it_is_unlocked(hass: HomeAssistant, garage) -> None:
    tries = []

    async def refuse(call: ServiceCall) -> None:
        tries.append(call)
        raise HomeAssistantError("another action is in progress")

    hass.services.async_register("climate", "set_hvac_mode", refuse)
    await run(hass)
    await close(hass)
    hass.states.async_set(LOCK, "unlocked")
    await settle(hass, 31)
    await settle(hass, 61)
    assert len(tries) == 1


async def test_an_engine_stop_comes_before_a_climate_one(
    hass: HomeAssistant, garage
) -> None:
    add_button(hass, "button.van_stop_climatisation")
    add_button(hass, "button.van_stop_engine")
    presses = async_mock_service(hass, "button", "press")
    await run(hass)
    await close(hass)
    assert [p.data["entity_id"] for p in presses] == ["button.van_stop_engine"]


async def test_a_car_that_says_nothing(hass: HomeAssistant, garage) -> None:
    """The car is asked to report once, then the household hears nobody can tell."""
    pushes, stops = garage  # noqa: F811
    add_button(hass, WAKE)
    presses = async_mock_service(hass, "button", "press")
    await run(hass)
    await close(hass)
    # Offline isn't off
    hass.states.async_set(ENGINE, "unavailable")
    hass.states.async_set(CLIMATE, "unavailable")
    await hass.async_block_till_done()
    assert len(said(pushes)) == 1
    await settle(hass, 121)
    assert [p.data["entity_id"] for p in presses] == [WAKE]
    await settle(hass, 301)
    assert "still can't tell that its engine is off" in said(pushes)[-1]
    assert (len(stops), len(presses)) == (1, 1)


async def test_offline_as_the_door_closes_keeps_what_it_said(
    hass: HomeAssistant, garage
) -> None:
    add_button(hass, STOP)
    presses = async_mock_service(hass, "button", "press")
    await run(hass)
    hass.states.async_set(ENGINE, "unavailable")
    hass.states.async_set(CLIMATE, "unavailable")
    await close(hass)
    assert len(presses) == 1


async def test_its_stop_button_comes_first(hass: HomeAssistant, garage) -> None:
    add_button(hass, STOP)
    presses = async_mock_service(hass, "button", "press")
    await run(hass)
    await close(hass)
    assert [p.data["entity_id"] for p in presses] == [STOP]
    assert garage[1] == []


async def test_a_car_with_no_way_to_stop_it(hass: HomeAssistant, garage) -> None:
    await run(hass)
    hass.states.async_set(CLIMATE, "unavailable")
    await close(hass)
    assert "Home Assistant has no way to stop it." in said(garage[0])[0]


async def test_two_doors_closing_send_one_stop(hass: HomeAssistant, garage) -> None:
    pushes, stops = garage  # noqa: F811
    await run(hass)
    door(hass, "open", "cover.second_garage_door")
    await close(hass)
    await close(hass, "cover.second_garage_door")
    assert (len(stops), len(said(pushes))) == (1, 1)


async def test_what_is_not_a_door_closing(hass: HomeAssistant, garage) -> None:
    await run(hass)
    # Back online still closed, first heard of closed, and not a garage's
    door(hass, "unavailable")
    door(hass, "closed")
    door(hass, "closed", "cover.new_garage_door")
    for state in ("open", "closed"):
        hass.states.async_set("cover.blind", state, {"device_class": "blind"})
    # Hidden, and a car's own
    registry = er.async_get(hass)
    hidden = registry.async_get_or_create(
        "cover", "demo", "x", hidden_by=er.RegistryEntryHider.USER
    )
    van = registry.async_get(CLIMATE)
    own = registry.async_get_or_create("cover", "kia_uvo", "y", device_id=van.device_id)
    await close(hass, hidden.entity_id)
    await close(hass, own.entity_id)
    assert garage[1] == []


async def test_a_door_that_closed_while_offline(hass: HomeAssistant, garage) -> None:
    await run(hass)
    for state in ("open", "unavailable", "closed"):
        door(hass, state)
    await hass.async_block_till_done()
    assert len(garage[1]) == 1


async def test_an_electric_car_is_left_alone(hass: HomeAssistant, garage) -> None:
    hass.states.async_set("climate.hatchback_driver_temp", "heat_cool")
    await close(hass)
    assert garage[1] == []


async def test_every_car_that_may_be_running(hass: HomeAssistant, garage) -> None:
    add_car(
        hass,
        "ha_kia_hyundai",
        "suv",
        [
            ("sensor", "fuel_level"),
            ("binary_sensor", "engine"),
            ("climate", "climate"),
            ("button", "remote_stop"),
            ("lock", "door_lock"),
            ("device_tracker", "location"),
        ],
    )
    hass.states.async_set("button.suv_remote_stop", "unknown")
    hass.states.async_set("binary_sensor.suv_engine", "on")
    hass.states.async_set("device_tracker.suv_location", "home")
    await hass.async_block_till_done()
    presses = async_mock_service(hass, "button", "press")
    await run(hass)
    await close(hass)
    assert len(presses) == 1
    assert len(garage[1]) == 1


@pytest.mark.parametrize(
    ("key", "stops"),
    [
        ("remote_stop", True),
        ("stop_engine", True),
        ("stop_climatisation", True),
        ("cancel_remote_start", True),
        ("stop_charging", False),
        ("stop_valet_mode", False),
        ("stop_horn_lights", False),
        ("remote_start", False),
        ("stop_window_heating", False),
    ],
)
def test_which_buttons_stop_an_engine(key: str, stops: bool) -> None:
    assert bool(STOPS.search(key)) is stops


@pytest.mark.parametrize(
    ("key", "wakes"),
    [
        ("force_refresh", True),
        ("wake", True),
        ("request_wake_up_from_car_hurts_12v_battery", True),
        ("remote_start", False),
        ("refresh_token", False),
    ],
)
def test_which_buttons_have_a_car_report(key: str, wakes: bool) -> None:
    assert bool(WAKES.search(key)) is wakes


async def test_a_second_start_after_it_went_off_is_pushed(
    hass: HomeAssistant, garage
) -> None:
    for on in (True, False, True):
        await run(hass, on=on)
        await settle(hass)
    starts = [p for p in garage[0] if p.data["title"] == "van: remote start"]
    assert len(starts) == 2
