"""Thermostat presets: Home, Away, Sleep and any the house adds.

A preset is a config subentry of the integration, so it's added, changed and
deleted on the integration's page: its name, and the setpoints it gives a
thermostat in Heat, in Cool and in Auto (a range). This module is what a preset
is and how thermostats compare with one; ``select.py`` has the entity that
picks one and keeps the thermostats in step.

Temperatures are kept with the unit they were typed in, so a house that changes
its unit system keeps its presets.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Any

from homeassistant.components.climate import (
    ATTR_TARGET_TEMP_HIGH,
    ATTR_TARGET_TEMP_LOW,
    ClimateEntityFeature,
    HVACMode,
)
from homeassistant.config_entries import ConfigEntry, ConfigSubentry
from homeassistant.const import (
    ATTR_SUPPORTED_FEATURES,
    ATTR_TEMPERATURE,
    UnitOfTemperature,
)
from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import entity_registry as er
from homeassistant.util.unit_conversion import TemperatureConverter

from .const import (
    CONF_HOUSE,
    CONF_PRESET_THERMOSTATS,
    CONF_THERMOSTAT_PRESETS,
    SUBENTRY_THERMOSTAT_PRESET,
)
from .modules import parse_house_config, registered_car_entities

OVERRIDE = "override"
"""The select's option while the thermostats match no preset (set by hand)."""

HEAT = "heat"
COOL = "cool"
AUTO_LOW = "auto_low"
AUTO_HIGH = "auto_high"
UNIT = "unit"

SETPOINTS = (HEAT, COOL, AUTO_LOW, AUTO_HIGH)
"""A preset's temperatures, as its subentry's data and its form name them."""

DEFAULTS: dict[str, dict[str, tuple[float, float, float, float]]] = {
    UnitOfTemperature.FAHRENHEIT: {
        "Home": (70, 70, 67, 73),
        "Away": (65, 75, 63, 77),
        "Sleep": (67, 73, 65, 74),
    },
    UnitOfTemperature.CELSIUS: {
        "Home": (21, 21, 19.5, 23),
        "Away": (18.5, 24, 17, 25),
        "Sleep": (19.5, 23, 18.5, 23.5),
    },
}
"""The presets a house starts with, by its temperature unit, in SETPOINTS' order."""

TOLERANCE = {UnitOfTemperature.FAHRENHEIT: 0.5, UnitOfTemperature.CELSIUS: 0.3}
"""How far a setpoint may be from a preset's and still be it: a thermostat that
works in the other unit reports it back rounded."""


@dataclass(frozen=True)
class Preset:
    """One preset, its temperatures in Home Assistant's unit."""

    id: str
    name: str
    heat: float
    cool: float
    auto_low: float
    auto_high: float

    @property
    def setpoints(self) -> list[float]:
        """Its temperatures, in SETPOINTS' order."""
        return [self.heat, self.cool, self.auto_low, self.auto_high]


def enabled(entry: ConfigEntry) -> bool:
    """Whether the house turned the presets on (options: Thermostat presets)."""
    return bool(entry.options.get(CONF_THERMOSTAT_PRESETS))


def preset_subentries(entry: ConfigEntry) -> list[ConfigSubentry]:
    """The entry's presets as they're stored, in the order they were added."""
    return [
        sub
        for sub in entry.subentries.values()
        if sub.subentry_type == SUBENTRY_THERMOSTAT_PRESET
    ]


def setpoints_in(data: Mapping[str, Any], unit: str) -> dict[str, float]:
    """A stored preset's temperatures in ``unit``, to the nearest half degree when
    they were typed in the other one."""
    kept = data.get(UNIT, unit)
    if kept == unit:
        return {key: float(data[key]) for key in SETPOINTS}
    return {
        key: round(TemperatureConverter.convert(float(data[key]), kept, unit) * 2) / 2
        for key in SETPOINTS
    }


def presets_of(hass: HomeAssistant, entry: ConfigEntry) -> list[Preset]:
    """The entry's presets, in Home Assistant's temperature unit."""
    unit = hass.config.units.temperature_unit
    return [
        Preset(id=sub.subentry_id, name=sub.title, **setpoints_in(sub.data, unit))
        for sub in preset_subentries(entry)
    ]


def add_default_presets(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Give a house that turned the presets on, and has none, Home, Away and Sleep.

    Call it before the entry's update listener is added: each one added would
    reload the entry.
    """
    if not enabled(entry) or preset_subentries(entry):
        return
    unit = hass.config.units.temperature_unit
    for name, temperatures in DEFAULTS[unit].items():
        hass.config_entries.async_add_subentry(
            entry,
            ConfigSubentry(
                data=MappingProxyType(
                    {**dict(zip(SETPOINTS, temperatures, strict=True)), UNIT: unit}
                ),
                subentry_type=SUBENTRY_THERMOSTAT_PRESET,
                title=name,
                unique_id=None,
            ),
        )


def preset_thermostats(hass: HomeAssistant, entry: ConfigEntry) -> list[str]:
    """The thermostats the presets set: the option's, else the dashboards' (the
    house settings), else every one that isn't hidden, disabled or a car's."""
    if chosen := entry.options.get(CONF_PRESET_THERMOSTATS):
        return list(chosen)
    house = parse_house_config(entry.options.get(CONF_HOUSE) or {})
    if zones := house.get("thermostats"):
        return [zone["entityId"] for zone in zones]
    registry = er.async_get(hass)
    known = {
        e.entity_id: e for e in registry.entities.values() if e.domain == "climate"
    }
    cars = registered_car_entities(registry)
    found = {
        entity_id
        for entity_id, e in known.items()
        if e.hidden_by is None and e.disabled_by is None and entity_id not in cars
    }
    found |= {i for i in hass.states.async_entity_ids("climate") if i not in known}
    return sorted(found)


def target_for(state: State | None, preset: Preset) -> dict[str, float] | None:
    """The setpoints ``preset`` gives a thermostat as it is now, as
    ``climate.set_temperature`` takes them.

    None when it takes none: it's off, offline, in another mode (dry, fan only),
    or in Auto without a range of its own.
    """
    if state is None:
        return None
    if state.state == HVACMode.HEAT:
        return {ATTR_TEMPERATURE: preset.heat}
    if state.state == HVACMode.COOL:
        return {ATTR_TEMPERATURE: preset.cool}
    ranged = (
        state.attributes.get(ATTR_SUPPORTED_FEATURES, 0)
        & ClimateEntityFeature.TARGET_TEMPERATURE_RANGE
    )
    if state.state in (HVACMode.HEAT_COOL, HVACMode.AUTO) and ranged:
        return {
            ATTR_TARGET_TEMP_LOW: preset.auto_low,
            ATTR_TARGET_TEMP_HIGH: preset.auto_high,
        }
    return None


def is_at(state: State, target: Mapping[str, float], unit: str) -> bool:
    """Whether a thermostat's setpoints are ``target``'s, give or take rounding."""
    for key, wanted in target.items():
        try:
            actual = float(state.attributes[key])
        except KeyError, TypeError, ValueError:
            return False
        if abs(actual - wanted) > TOLERANCE[unit] + 1e-6:
            return False
    return True


def matching(
    states: Iterable[State | None],
    presets: Iterable[Preset],
    current: str | None,
    unit: str,
) -> str | None:
    """Which option the thermostats are at.

    The name of the preset every running thermostat matches (``current`` while it
    still does, so two presets alike in one mode don't trade places), else
    OVERRIDE. None while no thermostat takes a preset: all off or offline.
    """
    presets = list(presets)
    fits = list(presets)
    running = False
    for state in states:
        kept = []
        for preset in presets:
            if (target := target_for(state, preset)) is None:
                break
            running = True
            if preset in fits and is_at(state, target, unit):
                kept.append(preset)
        else:
            fits = kept
    if not running:
        return None
    names = [preset.name for preset in fits]
    if current in names:
        return current
    return names[0] if names else OVERRIDE
