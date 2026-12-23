"""The widgets on the camera viewer: buttons an administrator places on a camera's
picture, each for a light, a switch, a lock, a cover, a scene or another camera.

Kept for the whole house, so everyone who opens a camera sees the same ones on it.
Two websocket commands:

- `raineworks_dashboards/camera_widgets/subscribe` (any user): every view's
  widgets now, and again after each change. A person is sent only the views of
  cameras, and the widgets of entities, they may read.
- `raineworks_dashboards/camera_widgets/save` (administrators): one view's
  widgets, replacing those it had.

A view is a camera by the prefix its entities share (`front_door`, whichever
resolution channel shows; `lib/camera-widgets.ts` has the same rule), or its
package lens (`front_door/package`), whose picture is another one. A widget's
place is a fraction of the picture (0 to 1 from its left and top), so it stays
on the same thing in the picture at any size; one kept `under` the picture, in the
row there, has a place too, for when it's put back. Tapping a widget calls Home
Assistant's own actions as the person who tapped it: nothing here acts for them.

A car's lock, switches and covers are never widgets: its own dialog asks twice before
unlocking or starting it, and keeps the house's Car controls limit.
"""

from __future__ import annotations

from collections.abc import Callable
import re
from typing import Any

from homeassistant.auth.models import User
from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.components.websocket_api import ActiveConnection
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers import config_validation as cv, entity_registry as er
from homeassistant.helpers.storage import Store
import voluptuous as vol

from .const import DOMAIN
from .modules import registered_car_entities

STORAGE_KEY = f"{DOMAIN}.camera_widgets"
DATA_WIDGETS = f"{DOMAIN}_camera_widgets"
# What a widget can be for
TARGET_DOMAINS = frozenset({"light", "switch", "lock", "cover", "scene", "camera"})
MAX_WIDGETS = 24
MAX_VIEWS = 100
MAX_NAME = 40
SAVE_DELAY = 1

VIEW = re.compile(r"[a-z0-9_]{1,200}(/package)?")
# What UniFi Protect adds to a camera's prefix for each of its streams
STREAM = re.compile(
    r"(_(high|medium|low)_resolution_channel|_package_camera)(_insecure)?$"
)

type Widget = dict[str, Any]


def _view(value: Any) -> str:
    """A view's key: a camera's prefix, with `/package` for its package lens."""
    if not isinstance(value, str) or not VIEW.fullmatch(value):
        raise vol.Invalid("not a camera view")
    return value


def _target(value: Any) -> str:
    """An entity a widget can be for."""
    entity_id = cv.entity_id(value)
    if entity_id.partition(".")[0] not in TARGET_DOMAINS:
        raise vol.Invalid(
            "a widget is for a light, switch, lock, cover, scene or camera"
        )
    return entity_id


def _unique_ids(widgets: list[Widget]) -> list[Widget]:
    """Refuse a list with two widgets of the same id."""
    if len({w["id"] for w in widgets}) != len(widgets):
        raise vol.Invalid("two widgets have the same id")
    return widgets


FRACTION = vol.All(vol.Coerce(float), vol.Range(min=0, max=1))
WIDGETS = vol.All(
    [
        {
            vol.Required("id"): vol.All(str, vol.Match(r"^[A-Za-z0-9_-]{1,40}\Z")),
            vol.Required("entity_id"): _target,
            vol.Required("x"): FRACTION,
            vol.Required("y"): FRACTION,
            # Its own name on the picture; else the entity's
            vol.Optional("name"): vol.All(
                str, vol.Strip, vol.Length(min=1, max=MAX_NAME)
            ),
            # In the row under the picture, not on it
            vol.Optional("under"): bool,
        }
    ],
    vol.Length(max=MAX_WIDGETS),
    _unique_ids,
)


class CameraWidgets:
    """Every view's widgets, kept in Home Assistant's storage."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self.views: dict[str, list[Widget]] = {}
        self._store: Store[dict[str, Any]] = Store(hass, 1, STORAGE_KEY)
        self._listeners: set[Callable[[], None]] = set()

    async def async_load(self) -> None:
        """The widgets saved before."""
        data = await self._store.async_load() or {}
        self.views = data.get("views", {})

    @callback
    def async_listen(self, listener: Callable[[], None]) -> Callable[[], None]:
        """Call `listener` after each change, until the returned function is called."""
        self._listeners.add(listener)
        return lambda: self._listeners.discard(listener)

    def visible_to(self, user: User) -> dict[str, list[Widget]]:
        """The views of cameras, and the widgets of entities, `user` may read.

        Never one for a car, though it was saved before its integration was known to
        be a car's.
        """
        cars = self._car_controls()

        def can_read(entity_id: str) -> bool:
            return user.permissions.check_entity(entity_id, POLICY_READ)

        cameras = {
            STREAM.sub("", entity_id.removeprefix("camera."))
            for entity_id in self.hass.states.async_entity_ids("camera")
            if can_read(entity_id)
        }
        shown: dict[str, list[Widget]] = {}
        for view, widgets in self.views.items():
            if view.partition("/")[0] not in cameras:
                continue
            if readable := [
                w
                for w in widgets
                if w["entity_id"] not in cars and can_read(w["entity_id"])
            ]:
                shown[view] = readable
        return shown

    def _car_controls(self) -> set[str]:
        """Every entity that controls a car (its cameras only show it)."""
        return {
            entity_id
            for entity_id in registered_car_entities(er.async_get(self.hass))
            if not entity_id.startswith("camera.")
        }

    @callback
    def async_save(self, view: str, widgets: list[Widget], user: User) -> None:
        """Replace a view's widgets with an administrator's list of them.

        Widgets `user` can't read (an administrator may be restricted too) aren't
        in their list, so they're kept rather than taken for removed. Raises
        ValueError past `MAX_WIDGETS` or `MAX_VIEWS`, and for a car's entity.
        """
        cars = self._car_controls()
        if any(w["entity_id"] in cars for w in widgets):
            raise ValueError("A car is controlled from its own dialog")
        ids = {w["id"] for w in widgets}
        unseen = [
            w
            for w in self.views.get(view, [])
            if w["id"] not in ids
            and not user.permissions.check_entity(w["entity_id"], POLICY_READ)
        ]
        kept = [*widgets, *unseen]
        if len(kept) > MAX_WIDGETS:
            raise ValueError(f"A camera has room for {MAX_WIDGETS} widgets")
        if kept and view not in self.views and len(self.views) >= MAX_VIEWS:
            raise ValueError(f"Only {MAX_VIEWS} cameras can have widgets")
        views = {k: v for k, v in self.views.items() if k != view}
        self.views = {**views, view: kept} if kept else views
        self._store.async_delay_save(lambda: {"views": self.views}, SAVE_DELAY)
        for listener in list(self._listeners):
            listener()


async def async_register_camera_widgets(hass: HomeAssistant) -> None:
    """Load the widgets and register their websocket commands."""
    widgets = hass.data[DATA_WIDGETS] = CameraWidgets(hass)
    await widgets.async_load()
    websocket_api.async_register_command(hass, ws_subscribe)
    websocket_api.async_register_command(hass, ws_save)


@websocket_api.websocket_command(
    {vol.Required("type"): f"{DOMAIN}/camera_widgets/subscribe"}
)
@callback
def ws_subscribe(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Every view's widgets this person may see, now and after each change."""
    widgets: CameraWidgets = hass.data[DATA_WIDGETS]

    @callback
    def send() -> None:
        connection.send_message(
            websocket_api.event_message(
                msg["id"], {"views": widgets.visible_to(connection.user)}
            )
        )

    connection.subscriptions[msg["id"]] = widgets.async_listen(send)
    connection.send_result(msg["id"])
    send()


@websocket_api.websocket_command(
    {
        vol.Required("type"): f"{DOMAIN}/camera_widgets/save",
        vol.Required("view"): _view,
        vol.Required("widgets"): WIDGETS,
    }
)
@websocket_api.require_admin
@callback
def ws_save(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Replace one view's widgets (administrators only)."""
    widgets: CameraWidgets = hass.data[DATA_WIDGETS]
    try:
        widgets.async_save(msg["view"], msg["widgets"], connection.user)
    except ValueError as err:
        connection.send_error(msg["id"], websocket_api.ERR_NOT_ALLOWED, str(err))
        return
    connection.send_result(msg["id"])
