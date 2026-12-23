"""The camera viewer's widgets: who may see and place them, and that they're kept."""

from typing import Any

from homeassistant.auth.models import User
from homeassistant.core import HomeAssistant
from homeassistant.helpers import entity_registry as er
import pytest
from pytest_homeassistant.common import MockUser, async_fire_time_changed
from pytest_homeassistant.typing import WebSocketGenerator

from custom_components.raineworks_dashboards.camera_widgets import (
    MAX_WIDGETS,
    STORAGE_KEY,
)

SUBSCRIBE = "raineworks_dashboards/camera_widgets/subscribe"
SAVE = "raineworks_dashboards/camera_widgets/save"
LAMP = {"id": "a", "entity_id": "light.porch", "x": 0.25, "y": 0.5}
GATE = {"id": "b", "entity_id": "camera.gate", "x": 1, "y": 0, "name": "Gate"}


@pytest.fixture(autouse=True)
def cameras(hass: HomeAssistant) -> None:
    """A front door camera (two channels) and one at the gate."""
    for camera in (
        "camera.front_door_high_resolution_channel",
        "camera.front_door_medium_resolution_channel",
        "camera.gate",
    ):
        hass.states.async_set(camera, "idle")


async def _call(client: Any, **message: Any) -> dict[str, Any]:
    await client.send_json_auto_id(message)
    return await client.receive_json()


async def _subscribe(client: Any) -> dict[str, Any]:
    """The views a new subscription is sent first."""
    assert (await _call(client, type=SUBSCRIBE))["success"]
    return (await client.receive_json())["event"]["views"]


async def test_everyone_is_sent_what_an_administrator_places(
    hass: HomeAssistant,
    setup,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    await setup()
    member = await hass_ws_client(hass, hass_read_only_access_token)
    assert await _subscribe(member) == {}
    admin = await hass_ws_client(hass)
    saved = await _call(admin, type=SAVE, view="front_door", widgets=[LAMP, GATE])
    assert saved["success"]
    assert (await member.receive_json())["event"]["views"] == {
        "front_door": [LAMP, GATE]
    }
    # Another view's are its own; an empty list clears one
    await _call(admin, type=SAVE, view="front_door/package", widgets=[LAMP])
    assert set((await member.receive_json())["event"]["views"]) == {
        "front_door",
        "front_door/package",
    }
    await _call(admin, type=SAVE, view="front_door", widgets=[])
    assert (await member.receive_json())["event"]["views"] == {
        "front_door/package": [LAMP]
    }


async def test_a_widget_can_be_kept_under_the_picture(
    hass: HomeAssistant, setup, hass_ws_client: WebSocketGenerator
) -> None:
    await setup()
    admin = await hass_ws_client(hass)
    under = {**LAMP, "under": True}
    saved = await _call(admin, type=SAVE, view="front_door", widgets=[under])
    assert saved["success"]
    assert await _subscribe(admin) == {"front_door": [under]}
    refused = await _call(
        admin, type=SAVE, view="front_door", widgets=[{**LAMP, "under": "yes"}]
    )
    assert refused["error"]["code"] == "invalid_format"


async def test_only_an_administrator_places_them(
    hass: HomeAssistant,
    setup,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_access_token: str,
) -> None:
    await setup()
    member = await hass_ws_client(hass, hass_read_only_access_token)
    refused = await _call(member, type=SAVE, view="front_door", widgets=[LAMP])
    assert not refused["success"]
    assert refused["error"]["code"] == "unauthorized"
    assert await _subscribe(member) == {}


async def test_a_person_is_sent_only_what_they_may_read(
    hass: HomeAssistant,
    setup,
    hass_ws_client: WebSocketGenerator,
    hass_read_only_user: User,
    hass_read_only_access_token: str,
) -> None:
    await setup()
    admin = await hass_ws_client(hass)
    await _call(admin, type=SAVE, view="front_door", widgets=[LAMP, GATE])
    await _call(admin, type=SAVE, view="gate", widgets=[LAMP])
    # Its name starts like the camera they may see, but it's another one
    hass.states.async_set("camera.front", "idle")
    await _call(admin, type=SAVE, view="front", widgets=[LAMP])
    hass_read_only_user.mock_policy(
        {
            "entities": {
                "entity_ids": {
                    "camera.front_door_medium_resolution_channel": {"read": True},
                    "light.porch": {"read": True},
                }
            }
        }
    )
    member = await hass_ws_client(hass, hass_read_only_access_token)
    assert await _subscribe(member) == {"front_door": [LAMP]}


async def test_saving_keeps_the_widgets_the_administrator_cannot_see(
    hass: HomeAssistant, setup, hass_admin_user: MockUser
) -> None:
    await setup()
    widgets = hass.data["raineworks_dashboards_camera_widgets"]
    widgets.async_save("front_door", [LAMP, GATE], hass_admin_user)
    restricted = MockUser()
    restricted.mock_policy({"entities": {"entity_ids": {"light.porch": True}}})
    widgets.async_save("front_door", [], restricted)
    assert widgets.views == {"front_door": [GATE]}


@pytest.mark.parametrize("entity_id", ["lock.front_door", "cover.garage_door"])
async def test_locks_and_covers_can_be_widgets(
    hass: HomeAssistant, setup, hass_ws_client: WebSocketGenerator, entity_id: str
) -> None:
    await setup()
    admin = await hass_ws_client(hass)
    widget = {**LAMP, "entity_id": entity_id}
    saved = await _call(admin, type=SAVE, view="front_door", widgets=[widget])
    assert saved["success"]
    assert await _subscribe(admin) == {"front_door": [widget]}


@pytest.mark.parametrize(
    "change",
    [
        {"view": "../secrets"},
        {"view": ""},
        {"widgets": [{**LAMP, "entity_id": "climate.hall"}]},
        {"widgets": [{**LAMP, "entity_id": "light"}]},
        {"widgets": [{**LAMP, "x": 1.2}]},
        {"widgets": [{**LAMP, "y": -0.1}]},
        {"widgets": [{**LAMP, "name": "   "}]},
        {"widgets": [{**LAMP, "name": "n" * 41}]},
        {"widgets": [{**LAMP, "service": "lock.unlock"}]},
        {"widgets": [LAMP, LAMP]},
        {"widgets": [{**LAMP, "id": str(i)} for i in range(MAX_WIDGETS + 1)]},
    ],
)
async def test_refuses_what_is_not_a_widget(
    hass: HomeAssistant,
    setup,
    hass_ws_client: WebSocketGenerator,
    change: dict[str, Any],
) -> None:
    await setup()
    admin = await hass_ws_client(hass)
    message = {"type": SAVE, "view": "front_door", "widgets": [LAMP], **change}
    assert not (await _call(admin, **message))["success"]
    assert await _subscribe(admin) == {}


async def test_they_are_stored_and_loaded_again(
    hass: HomeAssistant,
    setup,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
    freezer,
) -> None:
    hass_storage[STORAGE_KEY] = {
        "version": 1,
        "key": STORAGE_KEY,
        "data": {"views": {"gate": [LAMP]}},
    }
    await setup()
    admin = await hass_ws_client(hass)
    assert await _subscribe(admin) == {"gate": [LAMP]}
    await _call(admin, type=SAVE, view="front_door", widgets=[GATE])
    freezer.tick(2)
    async_fire_time_changed(hass)
    await hass.async_block_till_done()
    assert hass_storage[STORAGE_KEY]["data"] == {
        "views": {"gate": [LAMP], "front_door": [GATE]}
    }


async def test_a_car_is_never_a_widget(
    hass: HomeAssistant,
    setup,
    hass_ws_client: WebSocketGenerator,
    hass_storage: dict[str, Any],
) -> None:
    """Its own dialog asks twice and keeps the Car controls limit."""
    car = {**LAMP, "id": "c", "entity_id": "lock.van_door_lock"}
    er.async_get(hass).async_get_or_create(
        "lock", "kia_uvo", "van", suggested_object_id="van_door_lock"
    )
    hass_storage[STORAGE_KEY] = {
        "version": 1,
        "minor_version": 1,
        "key": STORAGE_KEY,
        "data": {"views": {"front_door": [LAMP, car]}},
    }
    await setup()
    admin = await hass_ws_client(hass)
    # One saved before isn't shown to anyone, an administrator included
    assert await _subscribe(admin) == {"front_door": [LAMP]}
    refused = await _call(admin, type=SAVE, view="front_door", widgets=[car])
    assert refused["error"]["message"] == "A car is controlled from its own dialog"
