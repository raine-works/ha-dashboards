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
  comes on while it's locked and not known to be away from home. That's also what
  driving out looks like, so unless the garage was already shut when the car said
  so, it's asked first whether it's still there (`car_ask.py`). If it doesn't
  say, it's pushed only with the garage shut. It's as quick as the integration's
  updates.

The push is Security and safety, which always comes through (`push.py`). What
happens as the garage closes on a car that may be running is `car_garage.py`.
"""

from __future__ import annotations

from collections.abc import Callable, Mapping
import re
from typing import Any

from homeassistant.const import EVENT_CALL_SERVICE, EVENT_STATE_CHANGED
from homeassistant.core import (
    Event,
    EventStateChangedData,
    HomeAssistant,
    callback,
)
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.helpers.event import async_call_later
from homeassistant.helpers.target import (
    TargetSelection,
    async_extract_referenced_entity_ids,
)

from .car_ask import Answer, CarAsk, reported_at
from .const import DOMAIN
from .engine_cars import (
    OFFLINE,
    EngineCar,
    away,
    discover,
    garage_doors,
    known_state,
    push_safety,
    running,
)

# How long a car's entities are given to agree (its lock beside its engine)
SETTLE_SECONDS = 5
# A start asked for here shows on the car later (Kia's cloud takes minutes): not a
# second one
SAME_START_SECONDS = 30 * 60

# An integration's own action that starts one ("start_climate", "engine_start")
START_ACTION = re.compile(
    r"^(remote_?)?start_(climate|engine|vehicle|preheat)"
    r"|(engine|preheat|auxheat|climatisation|remote)_?start$"
)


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
        # Cars seen running, being asked whether they're being driven
        self._asks: dict[str, CarAsk] = {}
        # Whether the garage closing on a car has it asked already (CarGarage's)
        self.asked_elsewhere: Callable[[EngineCar], bool] = lambda _car: False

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
    def drop_ask(self, car: EngineCar) -> None:
        """Stop asking a car whether it was started remotely."""
        if (ask := self._asks.pop(car.device_id, None)) is not None:
            ask.cancel()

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
            for ask in self._asks.values():
                ask.cancel()
            self._asks.clear()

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
                    self._seen(car)

            self._pending[car.device_id] = async_call_later(
                self.hass, SETTLE_SECONDS, settled
            )

    @callback
    def _seen(self, car: EngineCar) -> None:
        """Running and locked at home: started remotely, or being driven out."""
        if self.asked_elsewhere(car):
            return
        doors = garage_doors(self.hass, self.by_device())
        at = reported_at(self.hass, car)
        if (
            at is not None
            and doors
            and all(door.state == "closed" and door.last_changed < at for door in doors)
        ):
            self._tell(car, seen=True)
        elif car.device_id not in self._asks:
            self._asks[car.device_id] = CarAsk(
                self.hass, car, lambda answer: self._answered(car, answer)
            )

    @callback
    def _answered(self, car: EngineCar, answer: Answer) -> None:
        self._asks.pop(car.device_id, None)
        # Asked for in Home Assistant since
        if self.started_lately(car):
            return
        doors = garage_doors(self.hass, self.by_device())
        if answer is Answer.STILL_THERE or (
            answer is Answer.NONE
            # Nobody can tell: say so only where its exhaust has nowhere to go
            and doors
            and all(door.state == "closed" for door in doors)
        ):
            self._tell(car, seen=True, sure=answer is Answer.STILL_THERE)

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
        self,
        car: EngineCar,
        asked_by: str | None = None,
        seen: bool = False,
        sure: bool = True,
    ) -> None:
        self._told[car.device_id] = self.hass.loop.time()
        if seen:
            how = "It's running and locked, so it looks like a remote start" + (
                "." if sure else ", unless someone's driving it."
            )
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
