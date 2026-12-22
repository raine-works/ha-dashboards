"""The house's timers: a Home Assistant timer list, which every wall panel shows.

Any number of timers at once, started, paused, added to and cancelled by a panel, an
automation (`timer_list.create_timer`) or a voice: talking to Assist on the
dashboards names this list's device, so "set a pasta timer for 10 minutes" lands
here. Home Assistant counts them down, so they don't depend on a panel being awake,
and the integration announces each one as it finishes, once for the whole house.

Home Assistant's in-memory list forgets its timers on a restart and whenever the
integration's options are saved; this one keeps them.
"""

from __future__ import annotations

import asyncio
from datetime import timedelta
import logging
import re
from typing import Any

from homeassistant.components.timer_list import (
    InMemoryTimerListEntity,
    TimerItem,
    TimerListEvent,
    TimerListEventType,
    TimerStatus,
)
from homeassistant.config_entries import ConfigEntry
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.device_registry import DeviceEntryType, DeviceInfo
from homeassistant.helpers.entity_platform import AddConfigEntryEntitiesCallback
from homeassistant.helpers.restore_state import ExtraStoredData, RestoreEntity
from homeassistant.helpers.start import async_at_started
from homeassistant.util import dt as dt_util

from .announce import ANNOUNCE_SCHEMA
from .const import CONF_HOUSE, DOMAIN

_LOGGER = logging.getLogger(__name__)

UNIQUE_ID = "house_timers"
"""The list's unique_id, translation key and usual object id."""

ANNOUNCE_VOLUME = 80
"""How loud a finished timer is announced (percent)."""

MISSED_FINISH = timedelta(minutes=10)
"""A timer that ended at most this long before Home Assistant came back still announces;
an older one is only shown as finished."""

MAX_SPOKEN_NAME = 100
"""Characters of a timer's name the announcement says."""


def done_message(timer: TimerItem) -> str:
    """What's announced: by its name, else by the length it was started with."""
    name = re.sub(r"\s*\btimer$", "", (timer.name or "").strip(), flags=re.IGNORECASE)
    if name:
        return f"Your {name[:MAX_SPOKEN_NAME]} timer is done."
    seconds = round(timer.created_duration.total_seconds())
    for size, unit in ((3600, "hour"), (60, "minute"), (1, "second")):
        if seconds >= size and seconds % size == 0:
            return f"Your {seconds // size} {unit} timer is done."
    return "Your timer is done."


class _Kept(ExtraStoredData):
    """The list's timers, as Home Assistant's restore state keeps them."""

    def __init__(self, timers: list[TimerItem]) -> None:
        self.timers = timers

    def as_dict(self) -> dict[str, Any]:
        """As Home Assistant stores it (each timer as its websocket gives it)."""
        now = dt_util.utcnow()
        return {"timers": [timer.as_dict(now) for timer in self.timers]}


def restored(data: dict[str, Any]) -> TimerItem | None:
    """A kept timer back, or None when it can't be read."""
    try:
        paused = data["paused_remaining"]
        timer = TimerItem(
            timer_id=data["timer_id"],
            name=data["name"],
            status=TimerStatus(data["status"]),
            created_duration=timedelta(seconds=data["created_duration"]),
            created_at=dt_util.parse_datetime(data["created_at"], raise_on_error=True),
            total_duration=timedelta(seconds=data["total_duration"]),
            finishes_at=dt_util.parse_datetime(data["finishes_at"] or ""),
            paused_remaining=None if paused is None else timedelta(seconds=paused),
            ended_at=dt_util.parse_datetime(data["ended_at"] or ""),
        )
    except KeyError, TypeError, ValueError:
        return None
    if timer.status == TimerStatus.ACTIVE and timer.finishes_at is None:
        return None
    return timer


class HouseTimers(InMemoryTimerListEntity, RestoreEntity):
    """The house's timers, announced on its announcing speaker as they finish."""

    _attr_icon = "mdi:timer-outline"
    _attr_name = "House timers"
    _attr_translation_key = UNIQUE_ID
    _attr_unique_id = UNIQUE_ID
    # A device, so a voice command from the dashboards can name where its timers go
    _attr_device_info = DeviceInfo(
        identifiers={(DOMAIN, UNIQUE_ID)},
        name="House timers",
        manufacturer="Raineworks",
        entry_type=DeviceEntryType.SERVICE,
    )

    def __init__(self, entry: ConfigEntry) -> None:
        """Take the House settings' announcing speaker (none: the panels chime)."""
        super().__init__()
        self.entity_id = f"timer_list.{UNIQUE_ID}"
        self._entry = entry
        self._speaker: str | None = (entry.options.get(CONF_HOUSE) or {}).get(
            "announce_speaker"
        )
        # The panels read it: without one, or with it offline, they chime themselves
        self._attr_extra_state_attributes = {"announce_speaker": self._speaker}
        # Two ending together are said one after the other
        self._speaking = asyncio.Lock()

    @property
    def extra_restore_state_data(self) -> ExtraStoredData:
        """The timers, kept through a restart or a reload."""
        return _Kept(self.timers)

    async def async_added_to_hass(self) -> None:
        """Bring the kept timers back, running on toward the same end."""
        await super().async_added_to_hass()
        self.async_on_remove(self.async_subscribe_updates(self._changed))
        if (kept := await self.async_get_last_extra_data()) is None:
            return
        now = dt_util.utcnow()
        missed: list[str] = []
        for data in kept.as_dict().get("timers") or []:
            if (timer := restored(data)) is None:
                continue
            self._timers[timer.timer_id] = timer
            if timer.status != TimerStatus.ACTIVE or timer.finishes_at is None:
                continue
            if timer.finishes_at > now:
                self._schedule(timer, timer.finishes_at)
            elif now - timer.finishes_at <= MISSED_FINISH:
                missed.append(timer.timer_id)
            else:
                timer.status = TimerStatus.FINISHED
                timer.ended_at, timer.finishes_at = timer.finishes_at, None

        async def finish_missed(_hass: HomeAssistant) -> None:
            for timer_id in missed:
                # Not one a panel removed while Home Assistant was starting
                if timer_id in self._timers:
                    await self.async_finish_timer(timer_id)

        if missed:
            # Once the speaker's integration is there to announce it
            self.async_on_remove(async_at_started(self.hass, finish_missed))

    @callback
    def _changed(self, event: TimerListEvent) -> None:
        if event.event_type == TimerListEventType.FINISHED and self._speaker:
            self._entry.async_create_background_task(
                self.hass,
                self._announce(done_message(event.item)),
                "raineworks_dashboards timer done",
            )

    async def _announce(self, message: str) -> None:
        """Say it on the announcing speaker, in quiet hours too: a person set it."""
        data = ANNOUNCE_SCHEMA(
            {
                "message": message,
                "speakers": [self._speaker],
                "volume": ANNOUNCE_VOLUME,
                "quiet_hours": False,
                "tvs": False,
            }
        )
        async with self._speaking:
            try:
                result = await self.hass.data[f"{DOMAIN}_announcer"].announce(data)
            except Exception:  # The panels still say it's done
                _LOGGER.exception("Couldn't announce a finished timer")
                return
        if result.get("skipped"):
            _LOGGER.warning(
                "A finished timer wasn't announced on %s: %s",
                self._speaker,
                result["skipped"],
            )


async def async_setup_entry(
    hass: HomeAssistant,
    entry: ConfigEntry,
    async_add_entities: AddConfigEntryEntitiesCallback,
) -> None:
    """The house's one list."""
    async_add_entities([HouseTimers(entry)])
