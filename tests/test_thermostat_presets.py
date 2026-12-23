"""Thermostat presets: the select, the thermostats it sets, and the presets' forms."""

from __future__ import annotations

from datetime import timedelta
from types import MappingProxyType

from homeassistant.config_entries import ConfigSubentryData
from homeassistant.core import HomeAssistant, ServiceCall, State
from homeassistant.data_entry_flow import FlowResultType
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.util import dt as dt_util
from homeassistant.util.unit_system import METRIC_SYSTEM, US_CUSTOMARY_SYSTEM
import pytest
from pytest_homeassistant.common import (
    MockConfigEntry,
    async_fire_time_changed,
    mock_restore_cache_with_extra_data,
)

from custom_components.raineworks_dashboards.const import DOMAIN
from custom_components.raineworks_dashboards.thermostat_presets import (
    Preset,
    matching,
    presets_of,
)

SELECT = "select.thermostat_preset"
UP, DOWN = "climate.up", "climate.down"
RANGE = 2  # ClimateEntityFeature.TARGET_TEMPERATURE_RANGE
MOVIE = {
    "heat": 71,
    "cool": 71,
    "auto_low": 68,
    "auto_high": 74,
    "unit": "°F",
}


@pytest.fixture(autouse=True)
def fahrenheit(hass: HomeAssistant) -> None:
    """A house in Fahrenheit."""
    hass.config.units = US_CUSTOMARY_SYSTEM


def thermostat(hass: HomeAssistant, entity_id: str, mode: str, *setpoints) -> None:
    """A thermostat's state: one setpoint, or a range."""
    low, high = setpoints if len(setpoints) == 2 else (None, None)
    hass.states.async_set(
        entity_id,
        mode,
        {
            "supported_features": 1 | RANGE,
            "temperature": setpoints[0] if len(setpoints) == 1 else None,
            "target_temp_low": low,
            "target_temp_high": high,
        },
    )


@pytest.fixture
def sent(hass: HomeAssistant) -> list[dict]:
    """Two thermostats that take what they're sent; what they were sent."""
    calls: list[dict] = []

    async def set_temperature(call: ServiceCall) -> None:
        data = dict(call.data)
        calls.append(dict(data))
        state = hass.states.get(data.pop("entity_id"))
        hass.states.async_set(
            state.entity_id, state.state, {**state.attributes, **data}
        )

    hass.services.async_register("climate", "set_temperature", set_temperature)
    thermostat(hass, DOWN, "heat", 70)
    thermostat(hass, UP, "heat_cool", 67, 73)
    return calls


async def wait(hass: HomeAssistant, seconds: float) -> None:
    """Let `seconds` pass."""
    async_fire_time_changed(
        hass, dt_util.utcnow() + timedelta(seconds=seconds), fire_all=True
    )
    await hass.async_block_till_done()


async def pick(hass: HomeAssistant, option: str) -> None:
    await hass.services.async_call(
        "select", "select_option", {"entity_id": SELECT, "option": option}, True
    )


def preset(hass: HomeAssistant) -> str:
    return hass.states.get(SELECT).state


ON = {"thermostat_presets": True}


async def test_off_until_the_house_turns_them_on(hass: HomeAssistant, setup) -> None:
    """No select and no presets; turned off again, the select goes, the presets stay."""
    entry = await setup()
    assert hass.states.get(SELECT) is None
    assert not entry.subentries

    hass.config_entries.async_update_entry(entry, options=ON)
    await hass.async_block_till_done()
    assert hass.states.get(SELECT).attributes["options"] == [
        "Home",
        "Away",
        "Sleep",
        "override",
    ]
    hass.config_entries.async_update_entry(entry, options={})
    await hass.async_block_till_done()
    assert er.async_get(hass).async_get(SELECT) is None
    assert len(entry.subentries) == 3


async def test_picking_one_sets_each_thermostat_for_its_mode(
    hass: HomeAssistant, sent, setup
) -> None:
    await setup(ON)
    await wait(hass, 6)
    assert preset(hass) == "Home"
    await pick(hass, "Sleep")
    assert sent == [
        {"entity_id": DOWN, "temperature": 67},
        {"entity_id": UP, "target_temp_low": 65, "target_temp_high": 74},
    ]
    # Already there: nothing to send
    await pick(hass, "Sleep")
    assert len(sent) == 2


async def test_a_thermostat_that_is_off_is_left_alone(
    hass: HomeAssistant, sent, setup
) -> None:
    """And gets the preset for its mode a moment after it's switched on."""
    thermostat(hass, DOWN, "off")
    await setup(ON)
    await pick(hass, "Away")
    assert [call["entity_id"] for call in sent] == [UP]
    thermostat(hass, DOWN, "cool", 72)
    await hass.async_block_till_done()
    assert len(sent) == 1
    await wait(hass, 3.5)
    assert sent[-1] == {"entity_id": DOWN, "temperature": 75}


async def test_set_by_hand(hass: HomeAssistant, sent, setup) -> None:
    """Override when they match no preset, else the one they match."""
    await setup(ON)
    await wait(hass, 6)
    thermostat(hass, DOWN, "heat", 72)
    await hass.async_block_till_done()
    assert preset(hass) == "Home"
    await wait(hass, 6)
    assert preset(hass) == "override"
    # A mode change brings no preset back
    thermostat(hass, DOWN, "cool", 71)
    await wait(hass, 6)
    assert not sent
    # Every running thermostat at Away's setpoints
    thermostat(hass, DOWN, "cool", 75)
    thermostat(hass, UP, "off")
    await wait(hass, 6)
    assert preset(hass) == "Away"


async def test_picking_override_changes_nothing(
    hass: HomeAssistant, sent, setup
) -> None:
    await setup(ON)
    await pick(hass, "override")
    await wait(hass, 1)
    assert not sent


async def test_all_off_keeps_the_preset(hass: HomeAssistant, sent, setup) -> None:
    await setup(ON)
    await pick(hass, "Away")
    thermostat(hass, DOWN, "off")
    thermostat(hass, UP, "unavailable")
    await wait(hass, 6)
    assert preset(hass) == "Away"


async def test_an_offline_thermostat_gets_it_once_back(
    hass: HomeAssistant, sent, setup
) -> None:
    hass.states.async_set(DOWN, "unavailable")
    await setup(ON)
    await pick(hass, "Away")
    thermostat(hass, DOWN, "heat", 70)
    await hass.async_block_till_done()
    await wait(hass, 3.5)
    assert sent[-1] == {"entity_id": DOWN, "temperature": 65}


async def test_a_slow_thermostat_is_not_an_override(hass: HomeAssistant, setup) -> None:
    """One that reports late has time to; one that never does shows as it is."""

    async def taken(call: ServiceCall) -> None:
        """Accepted, and not reported."""

    hass.services.async_register("climate", "set_temperature", taken)
    thermostat(hass, DOWN, "heat", 71)
    await setup(ON)
    await pick(hass, "Away")
    # Something else about it changes while it's on its way
    thermostat(hass, DOWN, "heat", 71.2)
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=6))
    await hass.async_block_till_done()
    assert preset(hass) == "Away"
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=31))
    await hass.async_block_till_done()
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=40))
    await hass.async_block_till_done()
    assert preset(hass) == "override"


async def test_one_that_refuses_does_not_stop_the_others(
    hass: HomeAssistant, setup, caplog: pytest.LogCaptureFixture
) -> None:
    asked = []

    async def set_temperature(call: ServiceCall) -> None:
        asked.append(call.data["entity_id"])
        if call.data["entity_id"] == DOWN:
            raise HomeAssistantError("range too narrow")

    hass.services.async_register("climate", "set_temperature", set_temperature)
    thermostat(hass, DOWN, "heat", 70)
    thermostat(hass, UP, "heat", 70)
    await setup(ON)
    await pick(hass, "Away")
    assert asked == [DOWN, UP]
    assert "climate.down didn't take the Away preset: range too narrow" in caplog.text


async def test_which_thermostats(hass: HomeAssistant, sent, setup) -> None:
    """The option's, else the house settings', else every one."""
    entry = await setup({**ON, "preset_thermostats": [UP]})
    await pick(hass, "Away")
    assert [call["entity_id"] for call in sent] == [UP]
    hass.config_entries.async_update_entry(
        entry, options={**ON, "house": {"thermostats": [DOWN]}}
    )
    await hass.async_block_till_done()
    await pick(hass, "Sleep")
    assert [call["entity_id"] for call in sent] == [UP, DOWN]


async def test_a_cars_climate_is_never_set(hass: HomeAssistant, sent, setup) -> None:
    """Setting a car's climate can start its engine: a house preset leaves it alone."""
    er.async_get(hass).async_get_or_create(
        "climate", "kia_uvo", "car", suggested_object_id="car"
    )
    thermostat(hass, "climate.car", "auto", 70)
    # One of an integration the dashboards don't know, by what its device reports
    brand = MockConfigEntry(domain="some_brand")
    brand.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=brand.entry_id, identifiers={("some_brand", "wagon")}
    )
    for domain, name in (
        ("climate", "wagon_climate"),
        ("sensor", "wagon_odometer"),
        ("device_tracker", "wagon_location"),
    ):
        er.async_get(hass).async_get_or_create(
            domain,
            "some_brand",
            name,
            suggested_object_id=name,
            device_id=device.id,
            config_entry=brand,
        )
    thermostat(hass, "climate.wagon_climate", "auto", 70)
    await setup(ON)
    await pick(hass, "Away")
    assert {call["entity_id"] for call in sent} == {DOWN, UP}


async def test_takes_over_the_helper_from_before(hass: HomeAssistant, setup) -> None:
    hass.states.async_set("input_select.thermostat_preset", "sleep")
    await setup(ON)
    assert preset(hass) == "Sleep"


async def _add(hass: HomeAssistant, entry, data: dict):
    result = await hass.config_entries.subentries.async_init(
        (entry.entry_id, "thermostat_preset"), context={"source": "user"}
    )
    if result["type"] is FlowResultType.ABORT:
        return result
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], data
    )
    await hass.async_block_till_done()
    return result


async def test_adding_one(hass: HomeAssistant, sent, setup) -> None:
    entry = await setup(ON)
    typed = {k: v for k, v in MOVIE.items() if k != "unit"}
    result = await _add(hass, entry, {"name": " Movie night ", **typed})
    assert result["type"] is FlowResultType.CREATE_ENTRY
    assert hass.states.get(SELECT).attributes["options"][-2] == "Movie night"
    await pick(hass, "Movie night")
    assert sent[0] == {"entity_id": DOWN, "temperature": 71}


@pytest.mark.parametrize(
    ("change", "errors"),
    [
        ({"name": " "}, {"name": "name_blank"}),
        ({"name": "home"}, {"name": "name_taken"}),
        ({"name": "Override"}, {"name": "name_taken"}),
        ({"auto_high": 68}, {"auto_high": "range"}),
    ],
)
async def test_what_a_preset_can_not_be(
    hass: HomeAssistant, setup, change: dict, errors: dict
) -> None:
    entry = await setup(ON)
    typed = {k: v for k, v in MOVIE.items() if k != "unit"}
    result = await _add(hass, entry, {"name": "Movie", **typed, **change})
    assert result["type"] is FlowResultType.FORM
    assert result["errors"] == errors


async def test_none_to_add_while_they_are_off(hass: HomeAssistant, setup) -> None:
    result = await _add(hass, await setup(), {})
    assert result["reason"] == "presets_off"


async def _edit(hass: HomeAssistant, entry, name: str, change: dict) -> None:
    sub = next(s for s in entry.subentries.values() if s.title == name)
    result = await entry.start_subentry_reconfigure_flow(hass, sub.subentry_id)
    typed = {k: v for k, v in sub.data.items() if k != "unit"}
    result = await hass.config_entries.subentries.async_configure(
        result["flow_id"], {"name": name, **typed, **change}
    )
    assert result["reason"] == "reconfigure_successful"
    await hass.async_block_till_done()


async def test_editing_the_one_that_is_on_applies_it(
    hass: HomeAssistant, sent, setup
) -> None:
    entry = await setup(ON)
    await pick(hass, "Home")
    await _edit(hass, entry, "Away", {"heat": 60})
    assert not sent
    await _edit(hass, entry, "Home", {"heat": 69})
    assert sent == [{"entity_id": DOWN, "temperature": 69}]


async def test_renaming_the_one_that_is_on_keeps_it_on(
    hass: HomeAssistant, sent, setup
) -> None:
    entry = await setup(ON)
    await pick(hass, "Home")
    await _edit(hass, entry, "Home", {"name": "Comfort"})
    assert preset(hass) == "Comfort"
    assert not sent


async def test_kept_over_a_restart(hass: HomeAssistant, setup) -> None:
    """With the thermostats still off, only what was kept says which."""
    mock_restore_cache_with_extra_data(hass, [(State(SELECT, "Away"), {})])
    await setup(ON)
    assert preset(hass) == "Away"


async def test_celsius(hass: HomeAssistant) -> None:
    """Its own defaults, and presets typed in Fahrenheit converted."""
    hass.config.units = METRIC_SYSTEM
    entry = MockConfigEntry(domain=DOMAIN, options=ON)
    entry.add_to_hass(hass)
    assert await hass.config_entries.async_setup(entry.entry_id)
    assert presets_of(hass, entry)[0].setpoints == [21, 21, 19.5, 23]

    typed = MockConfigEntry(
        domain=DOMAIN,
        subentries_data=[
            ConfigSubentryData(
                data=MappingProxyType(MOVIE),
                subentry_type="thermostat_preset",
                title="Movie",
                unique_id=None,
            )
        ],
    )
    assert presets_of(hass, typed)[0].setpoints == [21.5, 21.5, 20, 23.5]


def test_matching_keeps_the_one_that_is_on() -> None:
    """Two alike in one mode don't trade places, and rounding is no change."""
    a = Preset("1", "A", 70, 75, 66, 74)
    b = Preset("2", "B", 70, 78, 60, 80)
    heat = State(DOWN, "heat", {"temperature": 69.8})
    assert matching([heat], [a, b], "B", "°F") == "B"
    assert matching([heat], [a, b], None, "°F") == "A"
    # Auto on a thermostat with one setpoint takes no preset
    single = State(UP, "heat_cool", {"temperature": 60, "supported_features": 1})
    assert matching([single], [a, b], "A", "°F") is None
    assert matching([heat, single], [a, b], "A", "°F") == "A"
    assert matching([], [a], "A", "°F") is None
