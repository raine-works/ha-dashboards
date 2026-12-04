"""Robot vacuums: the rooms each can clean, and a push when one needs help.

Any `vacuum.*` counts but a Litter-Robot's litter box (Home Assistant's
litterrobot integration makes it a vacuum too). The dashboards' own discovery
is `lib/vacuums.ts`; what's here is the part only the integration can do:

- **Rooms** (`raineworks_dashboards/vacuum_areas`): the areas each vacuum's map
  is matched to (its entity settings, Home Assistant's "Map areas"), which only
  an administrator can read through Home Assistant's own commands. Any user may
  ask, for the vacuums they may read, so a wall panel's or a member's dashboard
  can offer `vacuum.clean_area` by room.
- **Problems**: when a vacuum gets stuck, its bin fills or it says `error`, the
  household's phones get one push (category Cleaning, `push.py`), and the push
  is taken back once the problem is gone. A problem already there when Home
  Assistant starts, or when the vacuum comes back online, isn't news.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
import logging
from typing import Any

from homeassistant.auth.permissions.const import POLICY_READ
from homeassistant.components import websocket_api
from homeassistant.components.websocket_api import ActiveConnection
from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.event import async_call_later
import voluptuous as vol

from .const import CONF_HOUSE, DOMAIN
from .notify import NOTIFY_ACTION

_LOGGER = logging.getLogger(__name__)

# The push category (push.CATEGORIES) a vacuum's problems go out under
CATEGORY = "cleaning"

ERROR_KEYS = ("operational_error", "vacuum_error", "error")

# Matter's RVC operational errors (and the like), in a few words each: the same
# words as the dashboards' (lib/vacuums.ts)
PROBLEMS = {
    "unable_to_start_or_resume": "Can't start",
    "unable_to_complete_operation": "Couldn't finish",
    "failed_to_find_charging_dock": "Can't find its dock",
    "stuck": "Stuck",
    "dust_bin_missing": "Bin missing",
    "dust_bin_full": "Bin full",
    "water_tank_empty": "Water tank empty",
    "water_tank_missing": "Water tank missing",
    "water_tank_lid_open": "Water tank lid open",
    "mop_cleaning_pad_missing": "Mop pad missing",
    "low_battery": "Battery low",
    "cannot_reach_target_area": "Can't reach the room",
    "dirty_water_tank_full": "Dirty water tank full",
    "dirty_water_tank_missing": "Dirty water tank missing",
    "wheels_jammed": "Wheels jammed",
    "brush_jammed": "Brush jammed",
    "navigation_sensor_obscured": "Sensors need cleaning",
}
# Nothing wrong; or a command it refused, a reply rather than a problem
NO_PROBLEM = {
    "",
    "no_error",
    "none",
    "ok",
    "unknown",
    "unavailable",
    "command_invalid_in_state",
}
OFFLINE = {"unavailable", "unknown"}
# How long a vacuum's entities are given to agree before its problem is pushed
SETTLE_SECONDS = 5


def is_litter_box(entity_id: str, platform: str | None) -> bool:
    """A Litter-Robot's litter box, which the pets dialog shows instead."""
    return platform == "litterrobot" or entity_id.endswith("_litter_box")


def problem_of(error: str | None, vacuum_state: str | None) -> str | None:
    """What's wrong, in a few words ("Bin full"), or None: the error sensor's
    state, else "Needs help" when the vacuum says `error` with nothing more."""
    if error is not None and error not in NO_PROBLEM:
        return PROBLEMS.get(error) or error.replace("_", " ").capitalize()
    return "Needs help" if vacuum_state == "error" else None


@dataclass(frozen=True)
class Vacuum:
    """A vacuum the integration watches: its name and its error sensor."""

    entity_id: str
    name: str
    error_sensor: str | None


def discover(hass: HomeAssistant) -> list[Vacuum]:
    """Every robot vacuum Home Assistant shows (not hidden, never a litter box),
    with the error sensor on its device (by translation key, else by its id)."""
    entities = er.async_get(hass)
    devices = dr.async_get(hass)
    found: list[Vacuum] = []
    for state in hass.states.async_all("vacuum"):
        entry = entities.async_get(state.entity_id)
        if entry and entry.hidden_by:
            continue
        if is_litter_box(state.entity_id, entry.platform if entry else None):
            continue
        device = (
            devices.async_get(entry.device_id) if entry and entry.device_id else None
        )
        sensors = (
            [
                e
                for e in er.async_entries_for_device(entities, device.id)
                if e.domain == "sensor"
            ]
            if device
            else []
        )
        error = next(
            (e.entity_id for e in sensors if e.translation_key in ERROR_KEYS), None
        ) or next(
            (
                e.entity_id
                for e in sensors
                if any(e.entity_id.endswith(f"_{key}") for key in ERROR_KEYS)
            ),
            None,
        )
        name = (device and (device.name_by_user or device.name)) or state.name
        found.append(Vacuum(state.entity_id, name, error))
    return found


def area_ids(entry: er.RegistryEntry | None) -> list[str]:
    """The areas a vacuum's map is matched to (with at least one of its rooms)."""
    options = (entry.options.get("vacuum") or {}) if entry else {}
    mapping = options.get("area_mapping") or {}
    return [area for area, segments in mapping.items() if segments]


@callback
def async_register_vacuums(hass: HomeAssistant) -> None:
    """The rooms command."""
    websocket_api.async_register_command(hass, ws_vacuum_areas)


@websocket_api.websocket_command({vol.Required("type"): f"{DOMAIN}/vacuum_areas"})
@callback
def ws_vacuum_areas(
    hass: HomeAssistant, connection: ActiveConnection, msg: dict[str, Any]
) -> None:
    """Each vacuum's rooms (area ids), for any user, for the vacuums they may
    read: Home Assistant's own entity settings are for administrators."""
    entities = er.async_get(hass)
    permissions = connection.user.permissions
    connection.send_result(
        msg["id"],
        {
            "vacuums": {
                state.entity_id: area_ids(entities.async_get(state.entity_id))
                for state in hass.states.async_all("vacuum")
                if permissions.check_entity(state.entity_id, POLICY_READ)
            }
        },
    )


class VacuumProblems:
    """Pushes to the household when a vacuum gets a problem, and takes the push
    back once it's gone.

    A vacuum and its error sensor change one after the other (the error clears,
    then the vacuum leaves `error`), so a change is looked at once both have
    settled (`SETTLE_SECONDS`): one push for the problem, never a passing
    "Needs help" in between.
    """

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._vacuums: dict[str, Vacuum] | None = None
        # Each vacuum's problem as the phones were last told (or as first seen);
        # absent while it's offline or not yet seen
        self._told: dict[str, str | None] = {}
        self._pending: dict[str, Callable[[], None]] = {}

    def _by_id(self) -> dict[str, Vacuum]:
        if self._vacuums is None:
            self._vacuums = {v.entity_id: v for v in discover(self.hass)}
        return self._vacuums

    def _problem(self, vacuum: Vacuum) -> str | None | bool:
        """Its problem now, or False while it's offline (nothing to compare)."""
        state = self.hass.states.get(vacuum.entity_id)
        if state is None or state.state in OFFLINE:
            return False
        error = (
            self.hass.states.get(vacuum.error_sensor) if vacuum.error_sensor else None
        )
        return problem_of(error.state if error else None, state.state)

    @callback
    def async_start(self) -> Callable[[], None]:
        """Watch the vacuums and their error sensors; returns the stop."""
        for vacuum in self._by_id().values():
            if (problem := self._problem(vacuum)) is not False:
                self._told[vacuum.entity_id] = problem
        unsubs = [
            self.hass.bus.async_listen(
                EVENT_STATE_CHANGED, self._changed, event_filter=self._watches
            ),
            self.hass.bus.async_listen(
                er.EVENT_ENTITY_REGISTRY_UPDATED, self._registry_changed
            ),
            self.hass.bus.async_listen(
                dr.EVENT_DEVICE_REGISTRY_UPDATED, self._registry_changed
            ),
        ]

        def stop() -> None:
            for unsub in unsubs:
                unsub()
            for cancel in self._pending.values():
                cancel()
            self._pending.clear()

        return stop

    @callback
    def _registry_changed(self, _event: Event) -> None:
        # A vacuum added, hidden or renamed, or an error sensor on its device
        self._vacuums = None

    @callback
    def _watches(self, data: EventStateChangedData) -> bool:
        entity_id = data["entity_id"]
        if entity_id.startswith("vacuum."):
            return True
        return entity_id.startswith("sensor.") and any(
            v.error_sensor == entity_id for v in self._by_id().values()
        )

    @callback
    def _changed(self, event: Event[EventStateChangedData]) -> None:
        entity_id = event.data["entity_id"]
        # A vacuum whose integration loaded after this one (Matter waits for its
        # server): look again, or it would never be watched
        if entity_id.startswith("vacuum.") and entity_id not in self._by_id():
            self._vacuums = None
        for vacuum in self._by_id().values():
            if entity_id in (vacuum.entity_id, vacuum.error_sensor):
                self._settle(vacuum)

    @callback
    def _settle(self, vacuum: Vacuum) -> None:
        if (cancel := self._pending.pop(vacuum.entity_id, None)) is not None:
            cancel()
        now = self._problem(vacuum)
        if now is False:
            # Offline: what it says when it's back isn't news
            self._told.pop(vacuum.entity_id, None)
            return
        if vacuum.entity_id not in self._told:
            self._told[vacuum.entity_id] = now
            return

        @callback
        def settled(_now: Any) -> None:
            self._pending.pop(vacuum.entity_id, None)
            problem = self._problem(vacuum)
            if problem is False or problem == self._told.get(vacuum.entity_id):
                return
            self._told[vacuum.entity_id] = problem
            self.hass.async_create_task(self._push(vacuum, problem))

        self._pending[vacuum.entity_id] = async_call_later(
            self.hass, SETTLE_SECONDS, settled
        )

    def _home_path(self) -> str | None:
        entries = self.hass.config_entries.async_loaded_entries(DOMAIN)
        house = (entries[0].options.get(CONF_HOUSE) or {}) if entries else {}
        return house.get("home_path") or None

    async def _push(self, vacuum: Vacuum, problem: str | None) -> None:
        """A push about its problem, or (problem None) the push taken back."""
        tag = f"vacuum_{vacuum.entity_id.split('.', 1)[1]}"
        data: dict[str, Any] = {"tag": tag, "group": "vacuum", "channel": "Cleaning"}
        if problem is None:
            title, message = vacuum.name, "clear_notification"
            data = {"tag": tag}
        else:
            path = self._home_path()
            link = f"{path}?vacuum={vacuum.entity_id}" if path else None
            if link:
                data |= {"clickAction": link, "url": link}
            title = f"{vacuum.name} needs help"
            message = f"{problem}." + (" Tap to see it." if link else "")
        try:
            await self.hass.services.async_call(
                DOMAIN,
                NOTIFY_ACTION,
                {
                    "title": title,
                    "message": message,
                    "data": data,
                    "category": CATEGORY,
                },
                blocking=True,
                return_response=True,
            )
        except Exception:
            _LOGGER.exception("Couldn't tell the household about %s", vacuum.name)
