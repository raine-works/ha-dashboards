"""A push whenever a car with an engine is started remotely.

An engine left running in a closed garage fills it with carbon monoxide, so the
household hears of every remote start Home Assistant can see, with what the
garage doors are doing. The dashboards themselves only start one at home with
the garage open (`lib/car-start.ts`); nothing here can stop a start made
elsewhere, which is why its push matters most.

- **Asked for in Home Assistant**, whoever asks (a dashboard, an automation, a
  voice assistant): its climate turned on, its remote start pressed, or its
  integration's own action (`kia_uvo.start_climate`). Pushed as it's asked for,
  before the car answers.
- **Seen on the car** (its maker's app, a key fob): its climate or its engine
  comes on while it's locked and not known to be away from home. Someone
  driving it off unlocks it first, and it reads as locked and running on the
  road too, so away from home these aren't told apart and nothing is pushed.
  It's as quick as the integration's updates.

The push is Security and safety, which always comes through (`push.py`). What
happens as the garage closes on a car that may be running is `car_garage.py`.
"""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
import logging
import re
from typing import Any

from homeassistant.const import EVENT_CALL_SERVICE, EVENT_STATE_CHANGED
from homeassistant.core import (
    Event,
    EventStateChangedData,
    HomeAssistant,
    State,
    callback,
)
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.target import (
    TargetSelection,
    async_extract_referenced_entity_ids,
)

from .const import DOMAIN
from .modules import CAR_PLATFORMS, car_entities, entity_keys
from .notify import NOTIFY_ACTION

_LOGGER = logging.getLogger(__name__)

# The push category (push.CATEGORIES) a start goes out under
CATEGORY = "security"
# How long a car's entities are given to agree (its lock beside its engine)
SETTLE_SECONDS = 5
# A start asked for here shows on the car later (Kia's cloud takes minutes): not a
# second one
SAME_START_SECONDS = 30 * 60

OFFLINE = {"unavailable", "unknown"}
# What says a car burns fuel, and that one drives on a battery (hasEngine in
# lib/cars.ts, which has a car that may have an engine as "maybe": here one that
# charges has none)
FUEL = re.compile(
    r"(^|_)fuel(range)?(?!_type)(_|$)|tank_level|(^|_)oil_(level|life)(_|$)"
)
ELECTRIC = re.compile(
    r"(^|_)(ev|electric|charging|charger|plugged|state_of_charge|soc"
    r"|charge_(state|limit|port))(_|$)"
)
# The battery an electric car of CAR_PLATFORMS drives on (the battery role there)
DRIVE_BATTERY = {
    "ev_battery_percentage",
    "charge_state_battery_level",
    "charge_state_usable_battery_level",
}
# A control that may start the engine, or a heater that burns fuel (STARTS and
# STARTS_NOTHING in lib/cars.ts)
STARTS = re.compile(
    r"engine|ignition|start_vehicle|remote_?start|autostart|climat|air_?con|precond"
    r"|preheat|preclimat|hvac|webasto|auxiliary|aux_?heat"
)
STARTS_NOTHING = re.compile(
    r"(^|_)(stop|cancel|battery|departure|rpm|enginerpm"
    r"|with_climate|desired)(_|$)"
)
# A button that stops the engine (never one that ends charging, a horn or valet mode)
STOPS = re.compile(
    r"(^|_)(remote_?stop|(engine|vehicle|climate|climati[sz]ation|preheat)_?stop"
    r"|stop_?(engine|vehicle|remote_?start|climate|climati[sz]ation|preheat(er)?)"
    r"|cancel_?(remote_?|engine_?)?start)(_|$)"
)
# A button that has the car itself report (the refresh role in lib/cars.ts); it
# uses a little of its 12V battery
WAKES = re.compile(
    r"(^|_)(wake(_?up|_vehicle)?|(force|deep)_refresh|force_data_(update|refresh)"
    r"|refresh_vehicle_(status|data))(_|$)"
)
# When the car last reported, never when its integration last asked its cloud
REPORTED = re.compile(r"(^|_)last_(updated_at|synced_to_cloud)$")
# An integration's own action that starts one ("start_climate", "engine_start")
START_ACTION = re.compile(
    r"^(remote_?)?start_(climate|engine|vehicle|preheat)"
    r"|(engine|preheat|auxheat|climatisation|remote)_?start$"
)
# The engine's own sensor (its role in lib/cars.ts)
ENGINE_SENSOR = re.compile(r"(^|_)engine(_(on|running|is_running|status|state))?$")
NOT_ENGINE_SENSOR = re.compile(r"check|light|warn|fault|block")


@dataclass(frozen=True)
class EngineCar:
    """A car with an engine, and the entities a start shows on."""

    device_id: str
    name: str
    platforms: frozenset[str]
    climates: frozenset[str]
    # Buttons and switches that start it
    starters: frozenset[str]
    # Buttons that stop it, and that have it report
    stoppers: tuple[str, ...]
    wakers: tuple[str, ...]
    # The sensor that says when the car itself last reported
    reported: str | None
    engine: str | None
    lock: str | None
    tracker: str | None


def has_engine(platforms: set[str], keys: set[str]) -> bool:
    """Whether a car burns fuel, by its integrations and its entities' names."""
    if platforms & set(CAR_PLATFORMS):
        # Not any battery: a gas car reports its 12V one
        return "fuel_level" in keys or keys.isdisjoint(DRIVE_BATTERY)
    return any(FUEL.search(key) for key in keys) or not any(
        ELECTRIC.search(key) for key in keys
    )


def discover(hass: HomeAssistant) -> dict[str, EngineCar]:
    """Every car that has an engine, by its device; hidden and disabled entities
    still say what it is."""
    registry = er.async_get(hass)
    entries: dict[str, Mapping[str, Any]] = {
        entry.entity_id: {
            "platform": entry.platform,
            "translation_key": entry.translation_key,
            "device_id": entry.device_id,
        }
        for entry in registry.entities.values()
    }
    by_device: dict[str, dict[str, Mapping[str, Any]]] = {}
    for entity_id in car_entities(entries):
        if device_id := entries[entity_id]["device_id"]:
            by_device.setdefault(device_id, {})[entity_id] = entries[entity_id]
    devices = dr.async_get(hass)
    found: dict[str, EngineCar] = {}
    for device_id, own in by_device.items():
        named = dict(zip(own, entity_keys(own), strict=True))
        platforms = {entry["platform"] for entry in own.values()}
        if not has_engine(platforms, set(named.values())):
            continue

        def first(domain: str, *keys: str, named: dict[str, str] = named) -> str | None:
            ids = [i for i in sorted(named) if i.startswith(f"{domain}.")]
            return next(
                (i for i in ids if named[i] in keys),
                ids[0] if ids and not keys else None,
            )

        device = devices.async_get(device_id)
        found[device_id] = EngineCar(
            device_id=device_id,
            name=(device and (device.name_by_user or device.name)) or "A car",
            platforms=frozenset(platforms),
            climates=frozenset(i for i in named if i.startswith("climate.")),
            starters=frozenset(
                entity_id
                for entity_id, key in named.items()
                if entity_id.startswith(("button.", "switch."))
                and STARTS.search(key)
                and not STARTS_NOTHING.search(key)
            ),
            stoppers=tuple(
                entity_id
                # One for the climate may only end its heating
                for entity_id, key in sorted(
                    named.items(), key=lambda item: ("climat" in item[1], item[0])
                )
                if entity_id.startswith("button.") and STOPS.search(key)
            ),
            wakers=tuple(
                entity_id
                for entity_id, key in sorted(named.items())
                if entity_id.startswith("button.") and WAKES.search(key)
            ),
            reported=next(
                (
                    entity_id
                    for entity_id, key in sorted(named.items())
                    if entity_id.startswith("sensor.") and REPORTED.search(key)
                ),
                None,
            ),
            engine=next(
                (
                    entity_id
                    for entity_id, key in sorted(named.items())
                    if entity_id.startswith("binary_sensor.")
                    and ENGINE_SENSOR.search(key)
                    and not NOT_ENGINE_SENSOR.search(key)
                ),
                None,
            ),
            lock=first("lock", "door_lock") or first("lock"),
            tracker=first("device_tracker", "location") or first("device_tracker"),
        )
    return found


def known_state(hass: HomeAssistant, entity_id: str | None) -> str | None:
    """An entity's state, or None while it can't say (or there's none)."""
    state = hass.states.get(entity_id) if entity_id else None
    return None if state is None or state.state in OFFLINE else state.state


def running(hass: HomeAssistant, car: EngineCar) -> bool | None:
    """Whether a car last said its engine or climate is on; None when neither can
    say."""
    said = [known_state(hass, entity) for entity in (car.engine, *car.climates)]
    known = [state for state in said if state is not None]
    return any(state != "off" for state in known) if known else None


def away(hass: HomeAssistant, car: EngineCar) -> bool:
    """Known to be somewhere other than home."""
    return known_state(hass, car.tracker) not in (None, "home")


def garage_doors(hass: HomeAssistant, cars: Iterable[str]) -> list[State]:
    """The house's garage doors: never one of these cars' (device ids) own, nor a
    hidden one."""
    registry = er.async_get(hass)
    own = {
        entry.entity_id
        for device_id in cars
        for entry in er.async_entries_for_device(registry, device_id)
    }
    return [
        state
        for state in hass.states.async_all("cover")
        if state.attributes.get("device_class") == "garage"
        and state.entity_id not in own
        and not ((entry := registry.async_get(state.entity_id)) and entry.hidden_by)
    ]


def _starts(domain: str, service: str, data: Mapping[str, Any]) -> bool:
    """Whether an action on a car's climate, button or switch starts it."""
    if domain == "climate":
        if service in ("set_hvac_mode", "set_temperature"):
            return data.get("hvac_mode") not in (None, "off")
        return service in ("turn_on", "toggle")
    if domain == "switch":
        return service in ("turn_on", "toggle")
    return domain == "button" and service == "press"


class CarStarts:
    """Pushes to the household as a car with an engine is started remotely."""

    def __init__(self, hass: HomeAssistant) -> None:
        self.hass = hass
        self._cars: dict[str, EngineCar] | None = None
        # When each car's start was last pushed (the loop's clock)
        self._told: dict[str, float] = {}
        self._pending: dict[str, Callable[[], None]] = {}

    def by_device(self) -> dict[str, EngineCar]:
        if self._cars is None:
            self._cars = discover(self.hass)
        return self._cars

    def started_lately(self, car: EngineCar) -> bool:
        """Whether a start was pushed within the longest a remote start runs: the
        car may not have said so yet."""
        told = self._told.get(car.device_id)
        return told is not None and self.hass.loop.time() - told < SAME_START_SECONDS

    @callback
    def stopped(self, car: EngineCar) -> None:
        """The car says it has gone off: its next start is a new one."""
        self._told.pop(car.device_id, None)

    @callback
    def async_start(self) -> Callable[[], None]:
        """Watch the actions and the cars; returns the stop."""
        listen = self.hass.bus.async_listen
        unsubs = [
            listen(EVENT_CALL_SERVICE, self._called, event_filter=self._may_start),
            listen(EVENT_STATE_CHANGED, self._changed, event_filter=self._came_on),
            listen(er.EVENT_ENTITY_REGISTRY_UPDATED, self._registry_changed),
            listen(dr.EVENT_DEVICE_REGISTRY_UPDATED, self._registry_changed),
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
        self._cars = None

    # Asked for in Home Assistant --------------------------------------------

    @callback
    def _may_start(self, data: Mapping[str, Any]) -> bool:
        """The few actions worth resolving: every call in the house passes here."""
        domain, service = data["domain"], data["service"]
        if domain in ("climate", "switch", "button"):
            return _starts(domain, service, data.get("service_data") or {})
        return domain != DOMAIN and START_ACTION.search(service) is not None

    @callback
    def _called(self, event: Event) -> None:
        domain = event.data["domain"]
        data = event.data.get("service_data") or {}
        for car in self._started_by(domain, data):
            self._tell(car, asked_by=self._who(event.context.user_id))

    def _started_by(self, domain: str, data: Mapping[str, Any]) -> list[EngineCar]:
        """The cars an action starts."""
        cars = self.by_device().values()
        if domain not in ("climate", "switch", "button"):
            own = [car for car in cars if domain in car.platforms]
            ids = data.get("device_id")
            ids = [ids] if isinstance(ids, str) else ids or []
            # Its device unsaid (Kia's may be, with one car): any of that integration's
            return [car for car in own if car.device_id in ids] if ids else own
        if not cars:
            return []
        if data.get("entity_id") == "all":
            targets = set(self.hass.states.async_entity_ids(domain))
        else:
            selected = async_extract_referenced_entity_ids(
                self.hass, TargetSelection(dict(data))
            )
            targets = selected.referenced | selected.indirectly_referenced
        return [
            car
            for car in cars
            if targets & car.starters
            # A new temperature while it already runs isn't a start
            or any(
                known_state(self.hass, climate) in (None, "off")
                for climate in targets & car.climates
            )
        ]

    def _who(self, user_id: str | None) -> str | None:
        """The person signed in as this user, or None (an automation, a wall panel)."""
        if user_id is None:
            return None
        for state in self.hass.states.async_all("person"):
            if state.attributes.get("user_id") == user_id:
                return state.name
        return None

    # Seen on the car --------------------------------------------------------

    @callback
    def _came_on(self, data: EventStateChangedData) -> bool:
        """A car's climate or engine that was off and is on: coming back from
        offline isn't news."""
        entity_id = data["entity_id"]
        if not entity_id.startswith(("climate.", "binary_sensor.")):
            return False
        old, new = data["old_state"], data["new_state"]
        if old is None or new is None or old.state != "off":
            return False
        return new.state not in {"off", *OFFLINE} and any(
            entity_id == car.engine or entity_id in car.climates
            for car in self.by_device().values()
        )

    @callback
    def _changed(self, event: Event[EventStateChangedData]) -> None:
        entity_id = event.data["entity_id"]
        for car in self.by_device().values():
            if entity_id != car.engine and entity_id not in car.climates:
                continue
            if (cancel := self._pending.pop(car.device_id, None)) is not None:
                cancel()

            @callback
            def settled(_now: Any, car: EngineCar = car) -> None:
                self._pending.pop(car.device_id, None)
                if self.started_lately(car):
                    return
                if (
                    running(self.hass, car)
                    and known_state(self.hass, car.lock) == "locked"
                    and not away(self.hass, car)
                ):
                    self._tell(car, seen=True)

            self._pending[car.device_id] = async_call_later(
                self.hass, SETTLE_SECONDS, settled
            )

    # The push ---------------------------------------------------------------

    def _garage(self) -> str | None:
        """The garage doors that aren't open, in words ("" when all are), or None
        without one."""
        doors = garage_doors(self.hass, self.by_device())
        if not doors:
            return None
        shut = []
        for door in doors:
            if door.state in OFFLINE:
                shut.append(f"{door.name} is offline")
            elif door.state != "open":
                shut.append(f"{door.name} is {door.state}")
            elif door.attributes.get("current_position", 100) not in (None, 100):
                shut.append(f"{door.name} is only partly open")
        return ", ".join(shut)

    @callback
    def _tell(
        self, car: EngineCar, asked_by: str | None = None, seen: bool = False
    ) -> None:
        self._told[car.device_id] = self.hass.loop.time()
        if seen:
            how = "It's running and locked, so it looks like a remote start."
        else:
            by = f" by {asked_by}" if asked_by else ""
            how = f"Started from Home Assistant{by}."
        shut = None if away(self.hass, car) else self._garage()
        if shut:
            where = (
                f"{shut}. Open the garage or stop the engine:"
                " its exhaust is deadly in a closed one."
            )
        elif shut == "":
            where = "The garage is open: keep it open while it runs."
        elif away(self.hass, car):
            where = "It's away from home."
        else:
            where = "Never leave it running in a closed garage."
        self.hass.async_create_task(self._push(car, f"{how} {where}"))

    async def _push(self, car: EngineCar, message: str) -> None:
        await push_safety(
            self.hass,
            car,
            f"{car.name}: remote start",
            message,
            tag=f"car_start_{car.device_id}",
        )


async def push_safety(
    hass: HomeAssistant, car: EngineCar, title: str, message: str, tag: str
) -> None:
    """A Security and safety push about a car, to the whole household at once; one
    with the same tag replaces the last. A failure is logged, never raised."""
    try:
        await hass.services.async_call(
            DOMAIN,
            NOTIFY_ACTION,
            {
                "title": title,
                "message": message,
                "data": {
                    "tag": tag,
                    "group": "cars",
                    "channel": "Security",
                    # At once on Android, and through a Focus on iOS
                    "ttl": 0,
                    "priority": "high",
                    "push": {"interruption-level": "time-sensitive"},
                },
                "category": CATEGORY,
            },
            blocking=True,
            return_response=True,
        )
    except Exception:
        _LOGGER.exception("Couldn't tell the household about %s", car.name)
