"""Asks a running car whether it's still where it was, or being driven.

A car that's running, locked and at home may have been started remotely, or be
pulling out: many lock themselves, and what one says of its place is minutes old.
So once someone driving off is clear, the car itself is asked to report (which uses
a little of its 12V battery), and only what's new since counts: a position fixed
again, not the old one that can come with a status of now.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from enum import Enum
import logging
from typing import Any

from homeassistant.const import EVENT_STATE_CHANGED
from homeassistant.core import Event, EventStateChangedData, HomeAssistant, callback
from homeassistant.helpers.entity_component import async_update_entity
from homeassistant.helpers.event import async_call_later
from homeassistant.util import dt as dt_util
from homeassistant.util.location import distance

from .engine_cars import EngineCar, away, known_state, running

_LOGGER = logging.getLogger(__name__)

# When the car is asked to report (someone driving off is out of the home zone by
# then), when its integration is asked for the answer, and when that's given up on
QUESTION_SECONDS = 45
ANSWER_SECONDS = (75, 105, 150, 200)
NO_ANSWER_SECONDS = 240
# What a car says comes an entity at a time: how long until it's all in
SETTLE_SECONDS = 5
# A position further than this from where it was: it was moved
MOVED_METERS = 30


class Answer(Enum):
    """What came of asking a car."""

    # Running, locked, and newly fixed where it was
    STILL_THERE = "still_there"
    # It has left, or it's off
    GONE_OR_OFF = "gone_or_off"
    # It didn't say, or only part of that
    NONE = "none"


class CarAsk:
    """One question to one car; `answered` hears what came of it, once, unless it's
    cancelled first."""

    def __init__(
        self, hass: HomeAssistant, car: EngineCar, answered: Callable[[Answer], None]
    ) -> None:
        self.hass = hass
        self.car = car
        self._answered = answered
        self._place = car_place(hass, car)
        # When it was asked, and where it said it was just before
        self._asked: datetime | None = None
        self._old_place = self._place
        self._ran = running(hass, car)
        self._settling: Callable[[], None] | None = None
        self._unsubs = [
            hass.bus.async_listen(
                EVENT_STATE_CHANGED, self._said, event_filter=self._is_cars
            ),
            async_call_later(hass, QUESTION_SECONDS, self._question),
            *(
                async_call_later(hass, seconds, self._ask_integration)
                for seconds in ANSWER_SECONDS
            ),
            async_call_later(hass, NO_ANSWER_SECONDS, self._no_answer),
        ]

    @callback
    def cancel(self) -> None:
        """Drop the question: `answered` won't be called."""
        for unsub in self._unsubs:
            unsub()
        self._unsubs.clear()
        if self._settling is not None:
            self._settling()
            self._settling = None

    @callback
    def _done(self, answer: Answer) -> None:
        self.cancel()
        self._answered(answer)

    @callback
    def _question(self, _now: Any) -> None:
        self._asked = dt_util.utcnow()
        # Offline just now: its place of before may still come back
        self._old_place = car_place(self.hass, self.car) or self._place
        wake(self.hass, self.car)

    @callback
    def _ask_integration(self, _now: Any) -> None:
        refresh(self.hass, self.car)

    @callback
    def _no_answer(self, _now: Any) -> None:
        self._done(Answer.NONE)

    @callback
    def _is_cars(self, data: EventStateChangedData) -> bool:
        car = self.car
        return data["entity_id"] in (
            car.engine,
            car.tracker,
            car.reported,
            car.lock,
            *car.climates,
        )

    @callback
    def _said(self, _event: Event[EventStateChangedData]) -> None:
        if self._settling is not None:
            self._settling()
        self._settling = async_call_later(self.hass, SETTLE_SECONDS, self._judge)

    def _fresh(self) -> bool | None:
        """Whether the car has reported since it was asked; None when nothing says
        when it did."""
        at = reported_at(self.hass, self.car)
        return None if at is None or self._asked is None else at >= self._asked

    @callback
    def _judge(self, _now: Any) -> None:
        """Settle it, if what the car has said by now can."""
        self._settling = None
        car = self.car
        fresh = self._fresh()
        on = running(self.hass, car)
        # Off is news from a car that was on, whenever it says it
        if away(self.hass, car) or (on is False and (fresh or self._ran)):
            self._done(Answer.GONE_OR_OFF)
            return
        self._ran = self._ran or on
        place = car_place(self.hass, car)
        if (
            self._asked is not None
            and fresh is not False
            and on
            and known_state(self.hass, car.lock) in (None, "locked")
            # Fixed anew since it was asked: to the last digit the same is the old one
            and place is not None
            and place != self._old_place
            and self._place is not None
            and (distance(*self._place, *place) or 0) <= MOVED_METERS
        ):
            self._done(Answer.STILL_THERE)


def car_place(hass: HomeAssistant, car: EngineCar) -> tuple[float, float] | None:
    """Where a car says it is, exactly; None when it can't say."""
    if known_state(hass, car.tracker) is None:
        return None
    said = hass.states.get(car.tracker or "")
    if said is None:
        return None
    lat, lon = (said.attributes.get(key) for key in ("latitude", "longitude"))
    return None if lat is None or lon is None else (lat, lon)


def reported_at(hass: HomeAssistant, car: EngineCar) -> datetime | None:
    """When a car itself last reported; None when nothing says."""
    said = known_state(hass, car.reported)
    at = dt_util.parse_datetime(said) if said else None
    return dt_util.as_utc(at) if at else None


@callback
def wake(hass: HomeAssistant, car: EngineCar) -> None:
    """Have a car itself report: many say nothing as they're switched off. Nothing
    happens for one with no button for it."""
    for button in car.wakers:
        state = hass.states.get(button)
        if state is not None and state.state != "unavailable":
            hass.async_create_task(_press(hass, button))
            return


@callback
def refresh(hass: HomeAssistant, car: EngineCar) -> None:
    """Ask a car's integration for its latest, which leaves the car alone."""
    for entity_id in (car.engine, *sorted(car.climates), car.lock, car.tracker):
        if entity_id and hass.states.get(entity_id) is not None:
            hass.async_create_task(_update(hass, entity_id))
            return


async def _press(hass: HomeAssistant, button: str) -> None:
    try:
        await hass.services.async_call(
            "button", "press", {"entity_id": button}, blocking=True
        )
    except Exception as err:  # noqa: BLE001 - whatever its integration raises
        _LOGGER.warning("Couldn't ask a car to report: %s", err)


async def _update(hass: HomeAssistant, entity_id: str) -> None:
    try:
        await async_update_entity(hass, entity_id)
    except Exception as err:  # noqa: BLE001 - whatever its integration raises
        _LOGGER.warning("Couldn't refresh %s: %s", entity_id, err)
