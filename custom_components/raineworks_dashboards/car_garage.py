"""Stops a car left running as the garage closes on it, and tells the household.

An engine left running in a closed garage fills it, and the house, with carbon
monoxide. As any garage door closes, whoever or whatever closed it, each car with
an engine that's home is looked at. But a car that's running, locked and at home as
the door closes is also what every drive out looks like: many lock themselves, and
what one says of its place is minutes old. So nothing is sent on that alone.

- **It may be running** (its engine or climate was on when it last reported, or it
  was started remotely within the last half hour): once someone driving off is
  clear, the car itself is asked to report (`car_ask.py`), and that decides:
  - It has left, or it's off: nothing is sent.
  - It's running, locked, and a position fixed since is still where it was: it's
    sent a stop, and the household is pushed at the same moment.
  - It doesn't say, or only part of that (a status of now can come with a position
    of before): no stop, since someone may be driving it. The household is pushed
    that it may be running.
- **It's plainly off or away**: its integration is asked for its latest (which
  leaves the car alone) and it's looked at again for ten minutes.

A door that goes offline counts as closed too, once it has stayed offline for a few
minutes: a restart, a reload or a drop in the Wi-Fi is shorter. One that was already
closed isn't closing again.

After a stop, it's followed until the car says it's off: a stop that failed is
tried again, the car is asked once more, and after five minutes the household hears
that nobody can tell. Never one to an unlocked car: a remote start keeps it locked.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
import logging
from typing import Any

from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers.event import async_call_later

from .car_ask import Answer, CarAsk, refresh, wake
from .car_starts import CarStarts
from .engine_cars import (
    OFFLINE,
    EngineCar,
    away,
    garage_doors,
    known_state,
    push_safety,
    running,
)

_LOGGER = logging.getLogger(__name__)

# When a car that looked off or away is looked at again after the door closed; its
# integration is asked for its latest before each
LOOK_AGAIN_SECONDS = (30, 150, 600)
# A stop that failed is tried again after each of these (a start still on its way
# makes Kia's refuse the first)
RETRY_SECONDS = (30, 60)
# After a stop, not heard that it's off: its integration is asked, then the car
# itself (once), and then the household is told
ASK_SECONDS = (30, 210)
WAKE_SECONDS = 120
GIVE_UP_SECONDS = 300
# A door offline this long counts as closed
OFFLINE_SECONDS = 180
# A second bay's door closing this soon after is the same closing
SAME_CLOSING_SECONDS = 60


@dataclass
class _Watch:
    """One car, from a garage door closing until it's settled."""

    car: EngineCar
    door_id: str
    # What it did, in words
    what: str
    # When the door closed (the loop's clock)
    closed: float
    # The question to it, while it may be running
    ask: CarAsk | None = None
    # Whether it was sent a stop
    acted: bool = False
    timers: list[Callable[[], None]] = field(default_factory=list)

    def cancel(self) -> None:
        """Drop everything still to come."""
        if self.ask is not None:
            self.ask.cancel()
            self.ask = None
        for timer in self.timers:
            timer()
        self.timers.clear()


class CarGarage:
    """Stops a car that may be running as the garage closes, and says so."""

    def __init__(self, hass: HomeAssistant, starts: CarStarts) -> None:
        self.hass = hass
        self._starts = starts
        # Each garage door's last known state ("closed" once it's been offline too
        # long), and the wait of each that's offline
        self._doors: dict[str, str] = {}
        self._offline: dict[str, Callable[[], None]] = {}
        # What each car last said of its engine, kept while it's offline
        self._ran: dict[str, bool] = {}
        self._watches: dict[str, _Watch] = {}
        starts.asked_elsewhere = self._is_on_it

    def _is_on_it(self, car: EngineCar) -> bool:
        """Whether a car is being asked, or was sent a stop."""
        watch = self._watches.get(car.device_id)
        return watch is not None and (watch.ask is not None or watch.acted)

    @callback
    def async_start(self) -> Callable[[], None]:
        """Watch the garage doors and the cars; returns the stop."""
        cars = self._starts.by_device()
        for door in garage_doors(self.hass, cars):
            if door.state in OFFLINE:
                self._wait_for(door.entity_id)
            else:
                self._doors[door.entity_id] = door.state
        for car in cars.values():
            self._note(car)
        listen = self.hass.bus.async_listen
        unsubs = [
            listen(EVENT_STATE_CHANGED, self._door_moved, event_filter=self._is_door),
            listen(EVENT_STATE_CHANGED, self._car_said, event_filter=self._is_cars),
        ]

        def stop() -> None:
            for unsub in unsubs:
                unsub()
            for cancel in self._offline.values():
                cancel()
            self._offline.clear()
            for watch in self._watches.values():
                watch.cancel()
            self._watches.clear()

        return stop

    def _note(self, car: EngineCar) -> bool:
        """Keep what a car says of its engine; whether it just went off."""
        now = running(self.hass, car)
        if now is None:
            return False
        before = self._ran.get(car.device_id)
        self._ran[car.device_id] = now
        return before is True and not now

    # The garage -------------------------------------------------------------

    @callback
    def _is_door(self, data: EventStateChangedData) -> bool:
        entity_id, new = data["entity_id"], data["new_state"]
        return entity_id.startswith("cover.") and (
            entity_id in self._doors
            or entity_id in self._offline
            or (new is not None and new.attributes.get("device_class") == "garage")
        )

    @callback
    def _door_moved(self, event: Event[EventStateChangedData]) -> None:
        entity_id, door = event.data["entity_id"], event.data["new_state"]
        if door is not None and door.state in OFFLINE:
            if entity_id not in self._offline:
                self._wait_for(entity_id)
            return
        if (cancel := self._offline.pop(entity_id, None)) is not None:
            cancel()
        if door is None:
            self._doors.pop(entity_id, None)
            return
        before = self._doors.get(entity_id)
        self._doors[entity_id] = door.state
        # Closed when it's first heard of isn't closing
        if door.state == "closed" and before not in (None, "closed"):
            self._shut(entity_id, "closed")

    @callback
    def _wait_for(self, entity_id: str) -> None:
        """Count a door that went offline as closed, if it stays so. One not known
        since the start counts too: it may have closed meanwhile."""

        @callback
        def still_offline(_now: Any) -> None:
            self._offline.pop(entity_id, None)
            before = self._doors.get(entity_id)
            self._doors[entity_id] = "closed"
            if before != "closed":
                self._shut(entity_id, "went offline and may be closed")

        self._offline[entity_id] = async_call_later(
            self.hass, OFFLINE_SECONDS, still_offline
        )

    @callback
    def _shut(self, entity_id: str, how: str) -> None:
        """A garage door closed, or counts as closed: look at every car."""
        cars = self._starts.by_device()
        for door in garage_doors(self.hass, cars):
            if door.entity_id == entity_id:
                for car in cars.values():
                    self._closed_on(car, entity_id, f"{door.name} {how}")

    @callback
    def _closed_on(self, car: EngineCar, door_id: str, what: str) -> None:
        if (watch := self._watches.get(car.device_id)) is not None:
            if (
                watch.ask is not None or watch.acted
            ) and self.hass.loop.time() - watch.closed < SAME_CLOSING_SECONDS:
                return
            watch.cancel()
        self._note(car)
        watch = self._watches[car.device_id] = _Watch(
            car, door_id, what, self.hass.loop.time()
        )
        if self._look(watch):
            return
        refresh(self.hass, car)
        for seconds in LOOK_AGAIN_SECONDS:
            self._later(watch, seconds, self._look_again)
        # Time for what the last look asked for to come in
        self._later(watch, LOOK_AGAIN_SECONDS[-1] + 60, self._settle)

    def _later(
        self, watch: _Watch, seconds: float, then: Callable[[_Watch], Any]
    ) -> None:
        @callback
        def due(_now: Any) -> None:
            if self._watches.get(watch.car.device_id) is watch:
                then(watch)

        watch.timers.append(async_call_later(self.hass, seconds, due))

    def _done(self, watch: _Watch) -> None:
        watch.cancel()
        if self._watches.get(watch.car.device_id) is watch:
            del self._watches[watch.car.device_id]

    # Before a stop: may it be running? --------------------------------------

    @callback
    def _look(self, watch: _Watch) -> bool:
        """Ask the car if it may be running at home; whether it may."""
        car = watch.car
        if away(self.hass, car) or not (
            self._ran.get(car.device_id) or self._starts.started_lately(car)
        ):
            return False
        watch.cancel()
        # What a start seen on the car was waiting to hear, this hears now
        self._starts.drop_ask(car)
        watch.ask = CarAsk(self.hass, car, lambda answer: self._answered(watch, answer))
        return True

    @callback
    def _look_again(self, watch: _Watch) -> None:
        # Open again: there's nothing to fear until it next closes
        if self._doors.get(watch.door_id) != "closed":
            self._done(watch)
        elif not self._look(watch):
            refresh(self.hass, watch.car)

    @callback
    def _settle(self, watch: _Watch) -> None:
        """Nothing came of it: a later start isn't this closing's."""
        if watch.ask is None and not watch.acted:
            self._done(watch)

    @callback
    def _answered(self, watch: _Watch, answer: Answer) -> None:
        """What the car said, or that it didn't."""
        watch.ask = None
        # Open again: there's nothing to fear until it next closes
        if answer is Answer.GONE_OR_OFF or self._doors.get(watch.door_id) != "closed":
            self._done(watch)
        elif answer is Answer.STILL_THERE:
            self._act(watch)
        else:
            self._unsure(watch)

    @callback
    def _unsure(self, watch: _Watch) -> None:
        """Nobody can tell whether it's being driven: no stop, but say so."""
        self._done(watch)
        why = (
            "was running when it last reported"
            if self._ran.get(watch.car.device_id)
            else "was started remotely not long ago"
        )
        self._tell(
            watch.car,
            f"{watch.what}. The car {why}, and Home Assistant can't tell whether it's"
            " in there or being driven, so it wasn't sent a stop. If nobody's driving"
            " it, open the garage and switch it off: its exhaust is deadly in a closed"
            " one.",
        )

    @callback
    def _act(self, watch: _Watch) -> None:
        """It's in there and running: send the stop, say so, and follow the car."""
        car = watch.car
        watch.cancel()
        watch.acted = True
        call = self._stop_call(car)
        then = "Sending it a stop." if call else "Home Assistant has no way to stop it."
        self._tell(
            car,
            f"{watch.what}. The car is home and still running. {then} Open the"
            " garage: its exhaust is deadly in a closed one.",
        )
        if call:
            self.hass.async_create_task(self._send(watch, 0))
        for seconds in ASK_SECONDS:
            self._later(watch, seconds, lambda w: refresh(self.hass, w.car))
        self._later(watch, WAKE_SECONDS, lambda w: wake(self.hass, w.car))
        self._later(watch, GIVE_UP_SECONDS, self._give_up)

    # The stop, and what came of it ------------------------------------------

    def _stop_call(self, car: EngineCar) -> tuple[str, str, dict[str, Any]] | None:
        """The action that stops the car: its stop button, else its climate off,
        else its remote start switch off; None when it has none that's there."""
        states = self.hass.states

        def there(entity_id: str) -> bool:
            # A button never pressed is "unknown"
            state = states.get(entity_id)
            return state is not None and state.state != "unavailable"

        if button := next(filter(there, car.stoppers), None):
            return "button", "press", {"entity_id": button}
        if climate := next(filter(there, sorted(car.climates)), None):
            data = {"entity_id": climate, "hvac_mode": "off"}
            return "climate", "set_hvac_mode", data
        switches = sorted(i for i in car.starters if i.startswith("switch."))
        if switch := next(filter(there, switches), None):
            return "switch", "turn_off", {"entity_id": switch}
        return None

    async def _send(self, watch: _Watch, attempt: int) -> None:
        """One try at the stop; a failed one is tried again, and the last said."""
        car = watch.car
        # Unlocked since the last try: someone may be in it
        if known_state(self.hass, car.lock) == "unlocked":
            return
        try:
            if (call := self._stop_call(car)) is None:
                raise RuntimeError("its controls went offline")
            domain, service, data = call
            await self.hass.services.async_call(domain, service, data, blocking=True)
        except Exception as err:  # noqa: BLE001 - whatever its integration raises
            _LOGGER.warning("Couldn't stop %s: %s", car.name, err)
            if self._watches.get(car.device_id) is not watch:
                return
            if attempt < len(RETRY_SECONDS):
                self._later(
                    watch,
                    RETRY_SECONDS[attempt],
                    lambda w: self.hass.async_create_task(self._send(w, attempt + 1)),
                )
                return
            self._tell(
                car,
                "Home Assistant couldn't stop it. Open the garage and check whether its"
                " engine is running.",
            )

    @callback
    def _give_up(self, watch: _Watch) -> None:
        self._done(watch)
        self._tell(
            watch.car,
            "Home Assistant still can't tell that its engine is off. Open the garage"
            " and check it.",
        )

    # What the car says ------------------------------------------------------

    @callback
    def _is_cars(self, data: EventStateChangedData) -> bool:
        entity_id = data["entity_id"]
        return entity_id.startswith(
            ("binary_sensor.", "climate.", "device_tracker.", "sensor.")
        ) and any(
            entity_id in (car.engine, car.tracker, car.reported)
            or entity_id in car.climates
            for car in self._starts.by_device().values()
        )

    @callback
    def _car_said(self, event: Event[EventStateChangedData]) -> None:
        entity_id = event.data["entity_id"]
        for car in self._starts.by_device().values():
            if entity_id not in (
                car.engine,
                car.tracker,
                car.reported,
                *car.climates,
            ):
                continue
            went_off = self._note(car)
            if went_off:
                self._starts.stopped(car)
            if (watch := self._watches.get(car.device_id)) is None:
                continue
            if watch.ask is not None:
                continue
            if not watch.acted:
                # What it says comes an entity at a time: look once it's all in
                self._later(watch, 5, self._look_once)
            elif known_state(self.hass, car.tracker) and away(self.hass, car):
                # It was being driven after all
                self._done(watch)
                self._tell(car, "clear_notification")
            elif went_off:
                self._done(watch)
                self._tell(car, "Its engine is off now.")

    @callback
    def _look_once(self, watch: _Watch) -> None:
        if watch.acted or watch.ask is not None:
            return
        if self._doors.get(watch.door_id) != "closed":
            self._done(watch)
        else:
            self._look(watch)

    def _tell(self, car: EngineCar, message: str) -> None:
        self.hass.async_create_task(
            push_safety(
                self.hass,
                car,
                f"{car.name}: check its engine",
                message,
                tag=f"car_garage_{car.device_id}",
            )
        )
