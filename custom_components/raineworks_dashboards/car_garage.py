"""Stops a car left running as the garage closes on it, and tells the household.

An engine left running in a closed garage fills it, and the house, with carbon
monoxide. As any garage door closes, whoever or whatever closed it, each car with
an engine that's home is looked at. But a car that's running, locked and at home as
the door closes is also what every drive out looks like: many lock themselves, and
what one says of its place is minutes old. So nothing is sent on that alone.

- **It may be running** (its engine or climate was on when it last reported, or it
  was started remotely within the last half hour): once someone driving off is
  clear, the car itself is asked to report, and what it says decides:
  - It has left, or it's off: nothing is sent.
  - It's running, locked, and a position fixed since is still where it was: it's
    sent a stop, and the household is pushed at the same moment.
  - It doesn't say, or only part of that (a status of now can come with a position
    of before): no stop, since someone may be driving it. The household is pushed
    that it may be running.
- **It's plainly off or away**: its integration is asked for its latest (which
  leaves the car alone) and it's looked at again for ten minutes.

After a stop, it's followed until the car says it's off: a stop that failed is
tried again, the car is asked once more, and after five minutes the household hears
that nobody can tell. Never one to an unlocked car: a remote start keeps it locked.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass, field
from datetime import datetime
import logging
from typing import Any

from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers.entity_component import async_update_entity
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util
from homeassistant.util.location import distance

from .car_starts import (
    OFFLINE,
    CarStarts,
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
# A car that may be running: when it's asked to report (someone driving off is out
# of the home zone by then), when its integration is asked for the answer, and when
# the household is told without one
QUESTION_SECONDS = 45
ANSWER_SECONDS = (75, 105, 150, 200)
NO_ANSWER_SECONDS = 240
# A position further than this from where it was as the door closed: it was moved
MOVED_METERS = 30
# After a stop, not heard that it's off: its integration is asked, then the car
# itself (once), and then the household is told
ASK_SECONDS = (30, 210)
WAKE_SECONDS = 120
GIVE_UP_SECONDS = 300
# A second bay's door closing this soon after is the same closing
SAME_CLOSING_SECONDS = 60


@dataclass
class _Watch:
    """One car, from a garage door closing until it's settled."""

    car: EngineCar
    door_id: str
    door: str
    # When the door closed (the loop's clock), and where the car said it was
    closed: float
    place: tuple[float, float] | None
    # Whether it may be running, so it's being asked; when it was asked, and where
    # it said it was just before
    asking: bool = False
    asked: datetime | None = None
    place_asked: tuple[float, float] | None = None
    # Whether it was sent a stop
    acted: bool = False
    timers: list[Callable[[], None]] = field(default_factory=list)

    def cancel(self) -> None:
        """Drop everything still to come."""
        for timer in self.timers:
            timer()
        self.timers.clear()


class CarGarage:
    """Stops a car that may be running as the garage closes, and says so."""

    def __init__(self, hass: HomeAssistant, starts: CarStarts) -> None:
        self.hass = hass
        self._starts = starts
        # Each garage door's last known state: offline in between isn't a move
        self._doors: dict[str, str] = {}
        # What each car last said of its engine, kept while it's offline
        self._ran: dict[str, bool] = {}
        self._watches: dict[str, _Watch] = {}

    @callback
    def async_start(self) -> Callable[[], None]:
        """Watch the garage doors and the cars; returns the stop."""
        cars = self._starts.by_device()
        for door in garage_doors(self.hass, cars):
            if door.state not in OFFLINE:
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
        new = data["new_state"]
        return (
            data["entity_id"].startswith("cover.")
            and new is not None
            and new.state not in OFFLINE
            and new.attributes.get("device_class") == "garage"
        )

    @callback
    def _door_moved(self, event: Event[EventStateChangedData]) -> None:
        door = event.data["new_state"]
        if door is None:
            return
        before = self._doors.get(door.entity_id)
        self._doors[door.entity_id] = door.state
        # Closed when it's first heard of isn't closing
        if door.state != "closed" or before in (None, "closed"):
            return
        cars = self._starts.by_device()
        if door.entity_id not in {
            house.entity_id for house in garage_doors(self.hass, cars)
        }:
            return
        for car in cars.values():
            self._closed_on(car, door.entity_id, door.name)

    @callback
    def _closed_on(self, car: EngineCar, door_id: str, door: str) -> None:
        if (watch := self._watches.get(car.device_id)) is not None:
            if (
                watch.asking or watch.acted
            ) and self.hass.loop.time() - watch.closed < SAME_CLOSING_SECONDS:
                return
            watch.cancel()
        self._note(car)
        watch = self._watches[car.device_id] = _Watch(
            car, door_id, door, self.hass.loop.time(), self._place(car)
        )
        if self._look(watch):
            return
        self._ask(car)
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
        watch.asking = True
        self._later(watch, QUESTION_SECONDS, self._question)
        for seconds in ANSWER_SECONDS:
            self._later(watch, seconds, lambda w: self._ask(w.car))
        self._later(watch, NO_ANSWER_SECONDS, self._no_answer)
        return True

    @callback
    def _look_again(self, watch: _Watch) -> None:
        # Open again: there's nothing to fear until it next closes
        if self._doors.get(watch.door_id) != "closed":
            self._done(watch)
        elif not self._look(watch):
            self._ask(watch.car)

    @callback
    def _settle(self, watch: _Watch) -> None:
        """Nothing came of it: a later start isn't this closing's."""
        if not watch.asking:
            self._done(watch)

    # It may be: what does the car say? --------------------------------------

    def _place(self, car: EngineCar) -> tuple[float, float] | None:
        """Where the car says it is, exactly; None when it can't say."""
        if known_state(self.hass, car.tracker) is None:
            return None
        said = self.hass.states.get(car.tracker or "")
        if said is None:
            return None
        lat, lon = (said.attributes.get(key) for key in ("latitude", "longitude"))
        return None if lat is None or lon is None else (lat, lon)

    @callback
    def _question(self, watch: _Watch) -> None:
        """Ask the car itself: from here on, only what's new counts."""
        watch.asked = dt_util.utcnow()
        # Offline just now: its place of before may still come back
        watch.place_asked = self._place(watch.car) or watch.place
        self._wake(watch)

    def _fresh(self, watch: _Watch) -> bool | None:
        """Whether the car has reported since it was asked; None when nothing says
        when it did."""
        reported = known_state(self.hass, watch.car.reported)
        at = dt_util.parse_datetime(reported) if reported else None
        if at is None or watch.asked is None:
            return None
        return dt_util.as_utc(at) >= watch.asked

    @callback
    def _judge(self, watch: _Watch) -> None:
        """Settle it, if what the car has said by now can."""
        car = watch.car
        fresh = self._fresh(watch)
        on = running(self.hass, car)
        if away(self.hass, car) or (fresh and on is False):
            self._done(watch)
            return
        place = self._place(car)
        if (
            watch.asked is not None
            and fresh is not False
            and on
            and known_state(self.hass, car.lock) in (None, "locked")
            # Fixed anew since it was asked: to the last digit the same is the old one
            and place is not None
            and place != watch.place_asked
            and watch.place is not None
            and (distance(*watch.place, *place) or 0) <= MOVED_METERS
        ):
            self._act(watch)

    @callback
    def _no_answer(self, watch: _Watch) -> None:
        """Nobody can tell whether it's being driven: no stop, but say so."""
        self._done(watch)
        if self._doors.get(watch.door_id) != "closed":
            return
        why = (
            "was running when it last reported"
            if self._ran.get(watch.car.device_id)
            else "was started remotely not long ago"
        )
        self._tell(
            watch.car,
            f"{watch.door} closed, and it {why}. Home Assistant can't tell whether it's"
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
            f"{watch.door} closed with it home, and it's still running. {then} Open the"
            " garage: its exhaust is deadly in a closed one.",
        )
        if call:
            self.hass.async_create_task(self._send(watch, 0))
        for seconds in ASK_SECONDS:
            self._later(watch, seconds, lambda w: self._ask(w.car))
        self._later(watch, WAKE_SECONDS, self._wake)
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
    def _wake(self, watch: _Watch) -> None:
        """Have the car itself report: many say nothing as they're switched off."""
        for button in watch.car.wakers:
            state = self.hass.states.get(button)
            if state is not None and state.state != "unavailable":
                self.hass.async_create_task(self._press(button))
                return

    async def _press(self, button: str) -> None:
        try:
            await self.hass.services.async_call(
                "button", "press", {"entity_id": button}, blocking=True
            )
        except Exception as err:  # noqa: BLE001 - whatever its integration raises
            _LOGGER.warning("Couldn't ask a car to report: %s", err)

    def _ask(self, car: EngineCar) -> None:
        """Ask the car's integration for its latest."""
        for entity_id in (car.engine, *sorted(car.climates), car.lock, car.tracker):
            if entity_id and self.hass.states.get(entity_id) is not None:
                self.hass.async_create_task(self._update(entity_id))
                return

    async def _update(self, entity_id: str) -> None:
        try:
            await async_update_entity(self.hass, entity_id)
        except Exception as err:  # noqa: BLE001 - whatever its integration raises
            _LOGGER.warning("Couldn't refresh %s: %s", entity_id, err)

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
            if watch.asking and not watch.acted and went_off:
                self._done(watch)
            elif not watch.acted:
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
        if watch.acted:
            return
        if self._doors.get(watch.door_id) != "closed":
            self._done(watch)
        elif watch.asking:
            self._judge(watch)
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
