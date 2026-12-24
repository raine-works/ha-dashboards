"""The cars with an engine, what they say, and the household's push about one.

Shared by what watches for a remote start (`car_starts.py`) and for the garage
closing on a running car (`car_garage.py`). How a car and its engine are told from
its entities follows the dashboards' `lib/cars.ts`.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
import logging
import re
from typing import Any

from homeassistant.core import HomeAssistant, State
from homeassistant.helpers import device_registry as dr, entity_registry as er

from .const import DOMAIN
from .modules import CAR_PLATFORMS, car_entities, entity_keys
from .notify import NOTIFY_ACTION

_LOGGER = logging.getLogger(__name__)

# The push category (push.CATEGORIES) theirs go out under
CATEGORY = "security"
# What an entity reads while it can't say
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


def garage_shut(doors: Iterable[State]) -> bool:
    """Whether every one of these doors is closed, or offline and so may be; False
    without any."""
    doors = list(doors)
    return bool(doors) and all(
        door.state == "closed" or door.state in OFFLINE for door in doors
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
