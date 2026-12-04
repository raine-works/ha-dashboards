"""Robot vacuums: the rooms any user may clean, and a push when one needs help."""

from datetime import timedelta

from homeassistant.core import HomeAssistant
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.util import dt as dt_util
import pytest
from pytest_homeassistant_custom_component.common import (
    MockConfigEntry,
    async_fire_time_changed,
    async_mock_service,
)

from custom_components.raineworks_dashboards.vacuums import is_litter_box, problem_of

from .test_notify import phones  # noqa: F401

ROBOT = "vacuum.downstairs_robot"
ERROR = "sensor.downstairs_robot_operational_error"
OPTIONS = {"house": {"home_path": "/dashboard-home/home"}}


async def settle(hass: HomeAssistant) -> None:
    """Past the time a vacuum's entities are given to agree."""
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=10))
    await hass.async_block_till_done()


@pytest.fixture
def robot(hass: HomeAssistant, phones) -> dict:  # noqa: F811
    """A Matter robot vacuum with its error sensor and rooms, and a Litter-Robot."""
    matter = MockConfigEntry(domain="matter")
    matter.add_to_hass(hass)
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    device = devices.async_get_or_create(
        config_entry_id=matter.entry_id,
        identifiers={("matter", "robot")},
        name="Robot",
    )
    device = devices.async_update_device(device.id, name_by_user="Downstairs Robot")
    vacuum = entities.async_get_or_create(
        "vacuum",
        "matter",
        "robot",
        suggested_object_id="downstairs_robot",
        device_id=device.id,
        config_entry=matter,
    )
    entities.async_update_entity_options(
        vacuum.entity_id,
        "vacuum",
        {"area_mapping": {"kitchen": ["1"], "den": ["2", "3"], "attic": []}},
    )
    entities.async_get_or_create(
        "sensor",
        "matter",
        "robot_error",
        suggested_object_id="downstairs_robot_operational_error",
        device_id=device.id,
        config_entry=matter,
        translation_key="operational_error",
    )
    litter = MockConfigEntry(domain="litterrobot")
    litter.add_to_hass(hass)
    entities.async_get_or_create(
        "vacuum",
        "litterrobot",
        "lr4",
        suggested_object_id="kitty_box",
        config_entry=litter,
    )
    hass.states.async_set(ROBOT, "docked", {"friendly_name": "Robot"})
    hass.states.async_set(ERROR, "no_error")
    hass.states.async_set("vacuum.kitty_box", "docked")
    return {
        "alex": async_mock_service(hass, "notify", "mobile_app_alex_s_phone"),
    }


def test_problems_in_a_few_words() -> None:
    assert problem_of("dust_bin_full", "docked") == "Bin full"
    assert problem_of("side_brush_tangled", "error") == "Side brush tangled"
    assert problem_of("no_error", "cleaning") is None
    assert problem_of("command_invalid_in_state", "docked") is None
    assert problem_of(None, "error") == "Needs help"
    assert problem_of("unavailable", "error") == "Needs help"


def test_a_litter_box_is_not_a_robot_vacuum() -> None:
    assert is_litter_box("vacuum.anything", "litterrobot")
    assert is_litter_box("vacuum.kitty_litter_box", None)
    assert not is_litter_box("vacuum.downstairs_robot", "matter")


async def test_rooms_for_any_user_who_may_read_the_vacuum(
    hass: HomeAssistant, hass_ws_client, hass_admin_user, robot, setup
) -> None:
    await setup()
    # Not an administrator, and only allowed to read the robot
    hass_admin_user.groups = []
    hass_admin_user.mock_policy({"entities": {"entity_ids": {ROBOT: True}}})
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "raineworks_dashboards/vacuum_areas"})
    response = await client.receive_json()
    assert response["success"]
    # Only the areas matched to at least one of its rooms; the litter box unread
    assert response["result"] == {"vacuums": {ROBOT: ["kitchen", "den"]}}


async def test_no_rooms_without_a_map(
    hass: HomeAssistant, hass_ws_client, setup
) -> None:
    hass.states.async_set("vacuum.plain", "docked")
    await setup()
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "raineworks_dashboards/vacuum_areas"})
    response = await client.receive_json()
    assert response["result"] == {"vacuums": {"vacuum.plain": []}}


async def test_a_problem_is_pushed_once_then_taken_back(
    hass: HomeAssistant, robot, setup
) -> None:
    await setup(OPTIONS)
    hass.states.async_set(ROBOT, "cleaning")
    await settle(hass)
    assert robot["alex"] == []
    hass.states.async_set(ERROR, "dust_bin_full")
    hass.states.async_set(ROBOT, "error")
    await settle(hass)
    assert len(robot["alex"]) == 1
    push = robot["alex"][0].data
    assert push["title"] == "Downstairs Robot needs help"
    assert push["message"] == "Bin full. Tap to see it."
    assert push["data"]["tag"] == "vacuum_downstairs_robot"
    assert push["data"]["clickAction"] == f"/dashboard-home/home?vacuum={ROBOT}"
    # Emptied: the push is taken back from the phone
    hass.states.async_set(ERROR, "no_error")
    hass.states.async_set(ROBOT, "docked")
    await settle(hass)
    assert len(robot["alex"]) == 2
    assert robot["alex"][1].data["message"] == "clear_notification"
    assert robot["alex"][1].data["data"] == {"tag": "vacuum_downstairs_robot"}


async def test_a_problem_it_already_had_is_not_news(
    hass: HomeAssistant, robot, setup
) -> None:
    hass.states.async_set(ERROR, "stuck")
    await setup()
    hass.states.async_set(ROBOT, "error")
    await settle(hass)
    assert robot["alex"] == []
    # Back from offline with the same problem: still not news
    hass.states.async_set(ROBOT, "unavailable")
    hass.states.async_set(ROBOT, "error")
    await settle(hass)
    assert robot["alex"] == []
    # A different one is
    hass.states.async_set(ERROR, "wheels_jammed")
    await settle(hass)
    assert [c.data["message"] for c in robot["alex"]] == ["Wheels jammed."]


async def test_a_refused_command_or_a_litter_box_says_nothing(
    hass: HomeAssistant, robot, setup
) -> None:
    await setup()
    hass.states.async_set(ERROR, "command_invalid_in_state")
    hass.states.async_set("vacuum.kitty_box", "error")
    await settle(hass)
    assert robot["alex"] == []


async def test_a_problem_push_skips_who_turned_cleaning_off(
    hass: HomeAssistant, robot, setup
) -> None:
    from custom_components.raineworks_dashboards.push import async_preferences

    await setup()
    (await async_preferences(hass)).set("person.alex", "cleaning", False)
    hass.states.async_set(ERROR, "stuck")
    await settle(hass)
    assert robot["alex"] == []


async def test_a_vacuum_that_loads_after_the_integration_is_watched(
    hass: HomeAssistant, robot, setup
) -> None:
    # After a restart the vacuum's integration (Matter) can come up later
    hass.states.async_remove(ROBOT)
    await setup()
    hass.states.async_set(ROBOT, "docked")
    await settle(hass)
    assert robot["alex"] == []
    hass.states.async_set(ERROR, "stuck")
    await settle(hass)
    assert [c.data["message"] for c in robot["alex"]] == ["Stuck."]
