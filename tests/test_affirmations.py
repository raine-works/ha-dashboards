"""The household's daily affirmation."""

from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
import pytest
from pytest_homeassistant.common import MockConfigEntry
import voluptuous as vol

from custom_components.raineworks_dashboards.const import DOMAIN


async def test_there_is_one_for_the_household(
    hass: HomeAssistant, people, setup
) -> None:
    await setup()
    sensor = hass.states.get("sensor.daily_affirmation")
    assert sensor.state == "unknown"
    assert sensor.attributes["device_class"] == "timestamp"
    assert sensor.attributes["text"] is None
    # No household member has one of their own
    assert hass.states.get("sensor.daily_affirmation_alex") is None
    assert hass.states.get("sensor.daily_affirmation_sam") is None


async def test_the_action_writes_it(hass: HomeAssistant, people, setup) -> None:
    await setup()
    long = "You are steady. " * 30
    await hass.services.async_call(
        "raineworks_dashboards", "set_affirmation", {"text": long}, blocking=True
    )
    sensor = hass.states.get("sensor.daily_affirmation")
    # Not cut to a state's 255 characters
    assert sensor.attributes["text"] == long.strip()
    assert sensor.state != "unknown"


async def test_the_action_takes_no_person(hass: HomeAssistant, people, setup) -> None:
    """An earlier release's call, for one member, is refused, not shown to all."""
    await setup()
    with pytest.raises(vol.Invalid):
        await hass.services.async_call(
            "raineworks_dashboards",
            "set_affirmation",
            {"person": "person.sam", "text": "Sam, you are kind."},
            blocking=True,
        )
    with pytest.raises(vol.Invalid):
        await hass.services.async_call(
            "raineworks_dashboards", "set_affirmation", {"text": ""}, blocking=True
        )
    assert hass.states.get("sensor.daily_affirmation").state == "unknown"


async def test_each_members_former_sensor_is_removed(
    hass: HomeAssistant, people
) -> None:
    entry = MockConfigEntry(domain=DOMAIN, title="Raineworks Dashboards", options={})
    entry.add_to_hass(hass)
    registry = er.async_get(hass)
    former = registry.async_get_or_create(
        "sensor",
        DOMAIN,
        "affirmation_person.alex",
        config_entry=entry,
        suggested_object_id="daily_affirmation_alex",
    )
    assert former.entity_id == "sensor.daily_affirmation_alex"
    assert await hass.config_entries.async_setup(entry.entry_id)
    await hass.async_block_till_done()
    assert registry.async_get("sensor.daily_affirmation_alex") is None
    assert hass.states.get("sensor.daily_affirmation_alex") is None
    assert registry.async_get("sensor.daily_affirmation") is not None
