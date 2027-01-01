"""The household's daily affirmation: when it was written, and its words.

One for everyone, written by the `raineworks_dashboards.set_affirmation` action
(the house's morning automation); the dashboards' Daily dialog shows it, on the
wall panels too. The text is an attribute, so it isn't cut to a state's 255
characters. Kept through restarts. Earlier releases kept one per household
member (`sensor.daily_affirmation_<person>`): those are removed.
"""

from __future__ import annotations

from datetime import datetime

from homeassistant.components.sensor import SensorDeviceClass, SensorEntity
from homeassistant.config_entries import ConfigEntry
from homeassistant.const import Platform
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import entity_registry as er
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.restore_state import RestoreEntity
from homeassistant.util import dt as dt_util

from .const import DOMAIN

# hass.data's key for the sensor, which the set_affirmation action writes to
AFFIRMATION = f"{DOMAIN}_affirmation"

# The unique ids of the sensors each household member had (`affirmation_person.<id>`)
FORMER_UNIQUE_ID = "affirmation_person."


class Affirmation(SensorEntity, RestoreEntity):
    """The household's latest affirmation."""

    _attr_device_class = SensorDeviceClass.TIMESTAMP
    _attr_should_poll = False
    _attr_icon = "mdi:heart-outline"
    _attr_translation_key = "affirmation"
    _attr_unique_id = "affirmation"
    _attr_name = "Daily affirmation"

    def __init__(self) -> None:
        self.entity_id = "sensor.daily_affirmation"
        self._attr_native_value = None
        self._text: str | None = None

    @property
    def extra_state_attributes(self) -> dict[str, str | None]:
        return {"text": self._text}

    async def async_added_to_hass(self) -> None:
        await super().async_added_to_hass()
        self.hass.data[AFFIRMATION] = self
        self.async_on_remove(lambda: self.hass.data.pop(AFFIRMATION, None))
        last = await self.async_get_last_state()
        if last is not None and (at := dt_util.parse_datetime(last.state)):
            self._attr_native_value = at
            self._text = last.attributes.get("text")

    @callback
    def set(self, text: str, at: datetime | None = None) -> None:
        """Store an affirmation, written now unless `at` says when."""
        self._attr_native_value = at or dt_util.utcnow()
        self._text = text.strip()
        self.async_write_ha_state()


@callback
def remove_former(hass: HomeAssistant, entry: ConfigEntry) -> None:
    """Remove the sensors each household member had before there was one for all."""
    registry = er.async_get(hass)
    for entity in er.async_entries_for_config_entry(registry, entry.entry_id):
        if entity.domain == Platform.SENSOR and entity.unique_id.startswith(
            FORMER_UNIQUE_ID
        ):
            registry.async_remove(entity.entity_id)


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """The household's one affirmation."""
    remove_former(hass, entry)
    async_add_entities([Affirmation()])
