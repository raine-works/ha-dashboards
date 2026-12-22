"""The house's thermostat preset: a select of the presets, kept in step both ways.

Picking a preset sets every thermostat's setpoints for the mode it's in, and so
does switching a thermostat to Heat, Cool or Auto while a preset is on. Setpoints
changed any other way (by hand, on the wall, by an automation) select the preset
every running thermostat now matches, or Override when they match none. Override
picked by hand changes nothing: the thermostats keep what they have, and a mode
change no longer brings a preset back.

The presets themselves are the integration's subentries (thermostat_presets.py).
"""

from __future__ import annotations

from datetime import datetime
import logging
from typing import Any

from homeassistant.components.climate import (
    ATTR_TARGET_TEMP_HIGH,
    ATTR_TARGET_TEMP_LOW,
    DOMAIN as CLIMATE_DOMAIN,
    SERVICE_SET_TEMPERATURE,
)
from homeassistant.components.select import SelectEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import (
    ATTR_ENTITY_ID,
    ATTR_TEMPERATURE,
    STATE_UNAVAILABLE,
    STATE_UNKNOWN,
)
from homeassistant.core import (
    CALLBACK_TYPE,
    Event,
    EventStateChangedData,
    HomeAssistant,
    State,
    callback,
)
from homeassistant.exceptions import HomeAssistantError
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.event import async_call_later, async_track_state_change_event
from homeassistant.helpers.restore_state import ExtraStoredData, RestoreEntity
from homeassistant.helpers.start import async_at_started
import voluptuous as vol

from .thermostat_presets import (
    OVERRIDE,
    Preset,
    enabled,
    is_at,
    matching,
    preset_thermostats,
    presets_of,
    target_for,
)

_LOGGER = logging.getLogger(__name__)

UNIQUE_ID = "thermostat_preset"
"""The select's unique_id, translation key and usual object id."""

FORMER = "input_select.thermostat_preset"
"""The helper the dashboards read before this: its preset is taken over once."""

MODE_SETTLES = 3
"""Seconds after a mode change before the preset is applied: a thermostat reports its
own remembered setpoint for the new mode just after the mode, over one sent at once."""

SETPOINTS_SETTLE = 5
"""Seconds setpoints hold before they're compared with the presets (a run of taps)."""

REPORT_GRACE = 30
"""Seconds a thermostat has to report the setpoints it was sent. Until then its old
ones don't count as set by hand: one in the cloud can take a while."""

OFFLINE = (STATE_UNAVAILABLE, STATE_UNKNOWN)


class _Kept(ExtraStoredData):
    """The preset that was on, by id and setpoints, so a renamed one stays on and an
    edited one is applied."""

    def __init__(self, preset: Preset | None) -> None:
        self.preset = preset

    def as_dict(self) -> dict[str, Any]:
        """As Home Assistant stores it."""
        if self.preset is None:
            return {}
        return {"preset": self.preset.id, "setpoints": self.preset.setpoints}


def _setpoints(state: State) -> tuple[Any, ...]:
    return tuple(
        state.attributes.get(key)
        for key in (ATTR_TEMPERATURE, ATTR_TARGET_TEMP_LOW, ATTR_TARGET_TEMP_HIGH)
    )


class ThermostatPreset(SelectEntity, RestoreEntity):
    """Which preset the house's thermostats are on."""

    _attr_should_poll = False
    _attr_icon = "mdi:home-thermometer"
    _attr_name = "Thermostat preset"
    _attr_translation_key = UNIQUE_ID
    _attr_unique_id = UNIQUE_ID

    def __init__(self, presets: list[Preset], thermostats: list[str]) -> None:
        """Take the house's presets and the thermostats they set."""
        self.entity_id = f"select.{UNIQUE_ID}"
        self._presets = {preset.name: preset for preset in presets}
        self._thermostats = thermostats
        self._attr_options = [*self._presets, OVERRIDE]
        self._attr_current_option = None
        # Sent setpoints they haven't reported yet
        self._awaiting: set[str] = set()
        # Offline when the preset was picked: they get it once they're back
        self._missed: set[str] = set()
        self._timers: dict[str, CALLBACK_TYPE] = {}

    @property
    def extra_restore_state_data(self) -> ExtraStoredData:
        """What the state alone can't say: which preset, and what it was."""
        return _Kept(self._presets.get(self._attr_current_option or ""))

    async def async_added_to_hass(self) -> None:
        """Take up the preset that was on, and follow the thermostats."""
        await super().async_added_to_hass()
        edited = await self._restore()
        self.async_on_remove(
            async_track_state_change_event(
                self.hass, self._thermostats, self._thermostat_changed
            )
        )
        self.async_on_remove(self._cancel_timers)

        async def started(_: HomeAssistant) -> None:
            if edited:
                await self._apply(self._thermostats)
            self._check_soon()

        self.async_on_remove(async_at_started(self.hass, started))

    async def _restore(self) -> bool:
        """The option that was on before; whether its preset was edited since."""
        last = await self.async_get_last_state()
        if last is None:
            former = self.hass.states.get(FORMER)
            wanted = former.state.casefold() if former else None
            self._attr_current_option = next(
                (o for o in self._attr_options if o.casefold() == wanted), None
            )
            return False
        if last.state in self._attr_options:
            self._attr_current_option = last.state
        kept = await self.async_get_last_extra_data()
        data = kept.as_dict() if kept else {}
        for name, preset in self._presets.items():
            if preset.id == data.get("preset"):
                self._attr_current_option = name
                return preset.setpoints != data.get("setpoints")
        return False

    async def async_select_option(self, option: str) -> None:
        """Put the house on a preset, or on Override (which changes no thermostat)."""
        self._attr_current_option = option
        self._missed.clear()
        self._awaiting.clear()
        self.async_write_ha_state()
        await self._apply(self._thermostats)

    async def _apply(self, thermostats: list[str]) -> None:
        """Set thermostats to the preset that's on, but for those already there."""
        preset = self._presets.get(self._attr_current_option or "")
        if preset is None:
            return
        unit = self.hass.config.units.temperature_unit
        for entity_id in thermostats:
            state = self.hass.states.get(entity_id)
            if state is None or state.state in OFFLINE:
                self._missed.add(entity_id)
                continue
            self._missed.discard(entity_id)
            target = target_for(state, preset)
            if target is None or is_at(state, target, unit):
                continue
            self._awaiting.add(entity_id)
            self._after(REPORT_GRACE, "grace", self._grace_over)
            try:
                await self.hass.services.async_call(
                    CLIMATE_DOMAIN,
                    SERVICE_SET_TEMPERATURE,
                    {ATTR_ENTITY_ID: entity_id, **target},
                    blocking=True,
                    context=self._context,
                )
            except (HomeAssistantError, vol.Invalid) as err:
                # The others still get theirs; this one's setpoints then say Override
                _LOGGER.warning(
                    "%s didn't take the %s preset: %s", entity_id, preset.name, err
                )
                self._awaiting.discard(entity_id)
                self._check_soon()
            # Another preset was picked meanwhile: its own call sets the rest
            if self._presets.get(self._attr_current_option or "") is not preset:
                return

    @callback
    def _thermostat_changed(self, event: Event[EventStateChangedData]) -> None:
        old, new = event.data["old_state"], event.data["new_state"]
        if new is None or new.state in OFFLINE:
            return
        entity_id = new.entity_id
        was_offline = old is None or old.state in OFFLINE
        mode_changed = not was_offline and old.state != new.state
        preset = self._presets.get(self._attr_current_option or "")
        target = target_for(new, preset) if preset else None

        if target and (mode_changed or entity_id in self._missed):

            async def settled(_: datetime) -> None:
                self._timers.pop(entity_id, None)
                await self._apply([entity_id])

            self._after(MODE_SETTLES, entity_id, settled)
        elif mode_changed and (cancel := self._timers.pop(entity_id, None)):
            # Turned off again before it settled
            cancel()
        if target is None or is_at(
            new, target, self.hass.config.units.temperature_unit
        ):
            self._awaiting.discard(entity_id)
        if was_offline or mode_changed or _setpoints(old) != _setpoints(new):
            self._check_soon()

    @callback
    def _check_soon(self) -> None:
        """Compare the thermostats with the presets once they've settled."""
        self._after(SETPOINTS_SETTLE, "check", self._check)

    @callback
    def _check(self, _: datetime) -> None:
        self._timers.pop("check", None)
        if self._awaiting:
            return
        option = matching(
            [self.hass.states.get(entity_id) for entity_id in self._thermostats],
            self._presets.values(),
            self._attr_current_option,
            self.hass.config.units.temperature_unit,
        )
        if option is None or option == self._attr_current_option:
            return
        self._attr_current_option = option
        # The preset they were to get is no longer on
        self._missed.clear()
        self.async_write_ha_state()

    @callback
    def _grace_over(self, _: datetime) -> None:
        """A thermostat never reported what it was sent: go by what it does report."""
        self._timers.pop("grace", None)
        if self._awaiting:
            self._awaiting.clear()
            self._check_soon()

    @callback
    def _after(self, seconds: float, key: str, action: Any) -> None:
        """Run ``action`` in ``seconds``, in place of what ``key`` was waiting for."""
        if cancel := self._timers.pop(key, None):
            cancel()
        self._timers[key] = async_call_later(self.hass, seconds, action)

    @callback
    def _cancel_timers(self) -> None:
        for cancel in self._timers.values():
            cancel()
        self._timers.clear()


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """The preset select, once the house turned the presets on."""
    if enabled(entry):
        async_add_entities(
            [ThermostatPreset(presets_of(hass, entry), preset_thermostats(hass, entry))]
        )
        return
    # Turned off: gone, rather than unavailable for the dashboards to find
    registry = er.async_get(hass)
    for gone in er.async_entries_for_config_entry(registry, entry.entry_id):
        if gone.domain == "select" and gone.unique_id == UNIQUE_ID:
            registry.async_remove(gone.entity_id)
