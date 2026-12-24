"""The push as a car with an engine is started remotely, from Home Assistant or not."""

from datetime import timedelta

from homeassistant.core import Context, HomeAssistant
from homeassistant.helpers import device_registry as dr, entity_registry as er
from homeassistant.util import dt as dt_util
import pytest
from pytest_homeassistant.common import (
    MockConfigEntry,
    async_fire_time_changed,
    async_mock_service,
)

from custom_components.raineworks_dashboards.engine_cars import has_engine

from .test_notify import phones  # noqa: F401

CLIMATE = "climate.van_climate_control"
ENGINE = "binary_sensor.van_engine_is_running"
LOCK = "lock.van_door_lock"
TRACKER = "device_tracker.van_location"
GARAGE = "cover.garage_door"
REPORTED = "sensor.van_last_updated_at"


def add_car(
    hass: HomeAssistant, platform: str, name: str, entities: list[tuple[str, str]]
) -> str:
    """A car's device with these entities (domain, translation key); its id."""
    entry = MockConfigEntry(domain=platform)
    entry.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id, identifiers={(platform, name)}, name=name
    )
    for domain, key in entities:
        er.async_get(hass).async_get_or_create(
            domain,
            platform,
            f"{name}_{key}",
            suggested_object_id=f"{name}_{key}",
            translation_key=key,
            device_id=device.id,
            config_entry=entry,
        )
    return device.id


@pytest.fixture
def pushes(hass: HomeAssistant, phones) -> list:  # noqa: F811
    """A gas van at home behind a shut garage door, locked and off, and an electric
    hatchback; what's pushed to Alex's phone."""
    kia = [
        ("climate", "climate_control"),
        ("sensor", "fuel_level"),
        ("sensor", "car_battery_percentage"),
        ("binary_sensor", "engine_is_running"),
        ("lock", "door_lock"),
        ("device_tracker", "location"),
    ]
    hass.data["van"] = add_car(hass, "kia_uvo", "van", kia)
    hass.data["hatchback"] = add_car(
        hass,
        "teslemetry",
        "hatchback",
        [("climate", "driver_temp"), ("sensor", "charge_state_battery_level")],
    )
    hass.states.async_set(CLIMATE, "off")
    hass.states.async_set(ENGINE, "off")
    hass.states.async_set(LOCK, "locked")
    hass.states.async_set(TRACKER, "home")
    hass.states.async_set("climate.hatchback_driver_temp", "off")
    hass.states.async_set(
        GARAGE, "closed", {"device_class": "garage", "friendly_name": "Garage Door"}
    )
    for service in ("set_temperature", "set_hvac_mode", "turn_on", "turn_off"):
        async_mock_service(hass, "climate", service)
    return async_mock_service(hass, "notify", "mobile_app_alex_s_phone")


async def call(hass: HomeAssistant, domain: str, service: str, **data) -> None:
    """An action, as Alex."""
    await hass.services.async_call(
        domain, service, data, blocking=True, context=Context(user_id="u-alex")
    )
    await hass.async_block_till_done()


async def settle(hass: HomeAssistant, seconds: int = 10) -> None:
    async_fire_time_changed(hass, dt_util.utcnow() + timedelta(seconds=seconds))
    await hass.async_block_till_done()


async def test_a_start_from_home_assistant(hass: HomeAssistant, pushes, setup) -> None:
    await setup()
    # Its temperature and mode in one action
    await call(
        hass,
        "climate",
        "set_temperature",
        entity_id=CLIMATE,
        temperature=70,
        hvac_mode="auto",
    )
    assert len(pushes) == 1
    push = pushes[0].data
    assert push["title"] == "van: remote start"
    assert push["message"] == (
        "Started from Home Assistant by alex. Garage Door is closed. Open the garage or"
        " stop the engine: its exhaust is deadly in a closed one."
    )
    assert push["data"]["push"] == {"interruption-level": "time-sensitive"}
    # The car says so itself soon after: the same start
    hass.states.async_set(CLIMATE, "auto")
    await settle(hass)
    assert len(pushes) == 1


@pytest.mark.parametrize(
    ("domain", "service", "data"),
    [
        ("climate", "turn_on", {"entity_id": [CLIMATE]}),
        ("climate", "turn_on", {"entity_id": "all"}),
        ("climate", "set_hvac_mode", {"entity_id": CLIMATE, "hvac_mode": "auto"}),
        ("kia_uvo", "start_climate", {}),
    ],
)
async def test_every_way_to_ask(
    hass: HomeAssistant, pushes, setup, domain, service, data
) -> None:
    async_mock_service(hass, "kia_uvo", "start_climate")
    await setup()
    await call(hass, domain, service, **data)
    assert [p.data["title"] for p in pushes] == ["van: remote start"]


async def test_its_device_named(hass: HomeAssistant, pushes, setup) -> None:
    async_mock_service(hass, "kia_uvo", "start_climate")
    await setup()
    await call(hass, "climate", "turn_on", device_id=hass.data["van"])
    await call(hass, "kia_uvo", "start_climate", device_id=hass.data["van"])
    assert len(pushes) == 2
    # Another of the integration's cars, one without an engine
    await call(hass, "kia_uvo", "start_climate", device_id="other")
    assert len(pushes) == 2


async def test_what_starts_nothing(hass: HomeAssistant, pushes, setup) -> None:
    async_mock_service(hass, "kia_uvo", "stop_climate")
    await setup()
    await call(hass, "climate", "set_temperature", entity_id=CLIMATE, temperature=70)
    await call(hass, "climate", "set_hvac_mode", entity_id=CLIMATE, hvac_mode="off")
    await call(hass, "climate", "turn_off", entity_id=CLIMATE)
    await call(hass, "kia_uvo", "stop_climate")
    # An electric car, and the house's own thermostat
    await call(hass, "climate", "turn_on", entity_id="climate.hatchback_driver_temp")
    await call(hass, "climate", "turn_on", entity_id="climate.hallway")
    # A new temperature while it runs
    hass.states.async_set(LOCK, "unlocked")
    hass.states.async_set(CLIMATE, "auto")
    await call(hass, "climate", "set_hvac_mode", entity_id=CLIMATE, hvac_mode="auto")
    await settle(hass)
    assert pushes == []


def add_reported(hass: HomeAssistant) -> None:
    """The van's sensor of when it last reported."""
    er.async_get(hass).async_get_or_create(
        "sensor",
        "kia_uvo",
        "van_last_updated_at",
        suggested_object_id="van_last_updated_at",
        translation_key="last_updated_at",
        device_id=hass.data["van"],
    )


async def come_on(hass: HomeAssistant) -> None:
    """The van says it's running, having been off."""
    hass.states.async_set(ENGINE, "on")
    hass.states.async_set(CLIMATE, "auto")
    await settle(hass)


def van_at(hass: HomeAssistant, latitude: float, zone: str = "home") -> None:
    hass.states.async_set(TRACKER, zone, {"latitude": latitude, "longitude": 20.0})


def garage_door(hass: HomeAssistant, state: str) -> None:
    hass.states.async_set(
        GARAGE, state, {"device_class": "garage", "friendly_name": "Garage Door"}
    )


async def test_a_start_from_the_makers_app(hass: HomeAssistant, pushes, setup) -> None:
    """The car says it's still in there, once it's asked."""
    await setup()
    van_at(hass, 10.0)
    await come_on(hass)
    assert pushes == []
    await settle(hass, 46)
    van_at(hass, 10.00002)
    await hass.async_block_till_done()
    await settle(hass, 6)
    assert len(pushes) == 1
    assert (
        pushes[0]
        .data["message"]
        .startswith(
            "It's running and locked, so it looks like a remote start. Garage Door is"
            " closed."
        )
    )
    await settle(hass, 1000)
    assert len(pushes) == 1


async def test_a_start_seen_after_the_garage_shut(
    hass: HomeAssistant, pushes, setup
) -> None:
    """It can't have been driven out since: pushed at once."""
    add_reported(hass)
    await setup()
    said = dt_util.utcnow() + timedelta(seconds=1)
    hass.states.async_set(REPORTED, said.isoformat())
    await come_on(hass)
    assert len(pushes) == 1
    assert "unless someone's driving" not in pushes[0].data["message"]


async def test_a_report_from_before_the_garage_shut(
    hass: HomeAssistant, pushes, setup
) -> None:
    """Heard of late: it may have been on its way out."""
    add_reported(hass)
    await setup()
    said = dt_util.utcnow() - timedelta(minutes=5)
    hass.states.async_set(REPORTED, said.isoformat())
    await come_on(hass)
    assert pushes == []


async def test_driving_out_is_not_a_remote_start(
    hass: HomeAssistant, pushes, setup
) -> None:
    """It locks itself, and still reads as home as the garage closes behind it."""
    await setup()
    garage_door(hass, "open")
    van_at(hass, 10.0)
    await come_on(hass)
    garage_door(hass, "closed")
    await hass.async_block_till_done()
    await settle(hass, 46)
    van_at(hass, 10.5, "not_home")
    await hass.async_block_till_done()
    await settle(hass, 6)
    await settle(hass, 1000)
    assert pushes == []


async def test_a_car_that_does_not_say(hass: HomeAssistant, pushes, setup) -> None:
    """Nobody can tell: only said where its exhaust has nowhere to go."""
    await setup()
    await come_on(hass)
    await settle(hass, 1000)
    assert len(pushes) == 1
    assert (
        "unless someone's driving it. Garage Door is closed."
        in (pushes[0].data["message"])
    )


async def test_a_car_that_does_not_say_with_the_garage_open(
    hass: HomeAssistant, pushes, setup
) -> None:
    await setup()
    garage_door(hass, "open")
    await come_on(hass)
    await settle(hass, 1000)
    assert pushes == []


async def test_a_car_that_does_not_say_with_the_garage_offline(
    hass: HomeAssistant, pushes, setup
) -> None:
    """An offline door may be closed."""
    await setup()
    garage_door(hass, "unavailable")
    await come_on(hass)
    await settle(hass, 1000)
    assert "Garage Door is offline." in pushes[0].data["message"]


async def test_asked_for_while_the_car_is_asked(
    hass: HomeAssistant, pushes, setup
) -> None:
    await setup()
    await come_on(hass)
    hass.states.async_set(CLIMATE, "off")
    await call(hass, "climate", "turn_on", entity_id=CLIMATE)
    await settle(hass, 1000)
    assert len(pushes) == 1


@pytest.mark.parametrize(
    ("entity_id", "state"), [(LOCK, "unlocked"), (TRACKER, "not_home")]
)
async def test_someone_driving_is_not_a_remote_start(
    hass: HomeAssistant, pushes, setup, entity_id, state
) -> None:
    await setup()
    hass.states.async_set(entity_id, state)
    hass.states.async_set(ENGINE, "on")
    await settle(hass)
    assert pushes == []


async def test_already_running_or_back_online_is_not_news(
    hass: HomeAssistant, pushes, setup
) -> None:
    await setup()
    hass.states.async_set(ENGINE, "unavailable")
    hass.states.async_set(ENGINE, "on")
    await settle(hass)
    assert pushes == []


async def test_a_car_whose_place_is_unknown_counts_as_home(
    hass: HomeAssistant, pushes, setup
) -> None:
    await setup()
    hass.states.async_set(TRACKER, "unavailable")
    await come_on(hass)
    await settle(hass, 1000)
    assert len(pushes) == 1


async def test_what_the_garage_is_doing(hass: HomeAssistant, pushes, setup) -> None:
    await setup()
    attributes = {"device_class": "garage", "friendly_name": "Garage Door"}

    async def said(state: str, **more) -> str:
        hass.states.async_set(GARAGE, state, attributes | more)
        await call(hass, "climate", "turn_on", entity_id=CLIMATE)
        return pushes[-1].data["message"]

    assert "The garage is open" in await said("open", current_position=100)
    assert "Garage Door is only partly open." in await said("open", current_position=9)
    assert "Garage Door is offline." in await said("unavailable")
    hass.states.async_set(TRACKER, "not_home")
    assert (await said("closed")).endswith("It's away from home.")
    hass.states.async_set(TRACKER, "home")
    hass.states.async_remove(GARAGE)
    await call(hass, "climate", "turn_on", entity_id=CLIMATE)
    assert "Never leave it running" in pushes[-1].data["message"]


async def test_another_brands_remote_start_button(
    hass: HomeAssistant, pushes, setup
) -> None:
    add_car(
        hass,
        "subaru",
        "wagon",
        [
            ("sensor", "odometer"),
            ("lock", "door_locks"),
            ("button", "remote_start"),
            ("button", "remote_stop"),
            ("button", "horn"),
        ],
    )
    async_mock_service(hass, "button", "press")
    await setup()
    await call(hass, "button", "press", entity_id="button.wagon_remote_stop")
    await call(hass, "button", "press", entity_id="button.wagon_horn")
    assert pushes == []
    await call(hass, "button", "press", entity_id="button.wagon_remote_start")
    assert [p.data["title"] for p in pushes] == ["wagon: remote start"]


async def test_nobody_can_turn_it_off(hass: HomeAssistant, pushes, setup) -> None:
    from custom_components.raineworks_dashboards.push import async_preferences

    await setup()
    (await async_preferences(hass)).set("person.alex", "security", False)
    await call(hass, "climate", "turn_on", entity_id=CLIMATE)
    assert len(pushes) == 1


async def test_nothing_after_unloading(hass: HomeAssistant, pushes, setup) -> None:
    entry = await setup()
    hass.states.async_set(ENGINE, "on")
    await hass.async_block_till_done()
    assert await hass.config_entries.async_unload(entry.entry_id)
    await settle(hass)
    assert pushes == []


def test_has_engine() -> None:
    # A gas Kia's battery is its 12V one
    assert has_engine({"kia_uvo"}, {"car_battery_percentage"})
    assert has_engine({"kia_uvo"}, {"fuel_level", "ev_battery_percentage"})
    assert not has_engine({"kia_uvo"}, {"ev_battery_percentage"})
    assert not has_engine({"tessie"}, {"charge_state_battery_level"})
    assert has_engine({"volvo"}, {"odometer", "fuel_amount", "charging_power"})
    assert has_engine({"subaru"}, {"odometer", "remote_start"})
    assert not has_engine({"rivian"}, {"odometer", "charging_status"})


@pytest.fixture
def usa(hass: HomeAssistant, pushes) -> None:
    """A gas car of the other Kia integration, whose entities have names and no
    translation keys."""
    entry = MockConfigEntry(domain="ha_kia_hyundai")
    entry.add_to_hass(hass)
    device = dr.async_get(hass).async_get_or_create(
        config_entry_id=entry.entry_id,
        identifiers={("ha_kia_hyundai", "suv")},
        name="SUV",
    )
    for entity_id in (
        "climate.suv_climate",
        "sensor.suv_fuel_level",
        "sensor.suv_12v_battery",
        "sensor.suv_odometer",
        "binary_sensor.suv_engine",
        "binary_sensor.suv_hvac",
        "binary_sensor.suv_low_fuel_light",
        "lock.suv_door_lock",
        "device_tracker.suv_location",
        "button.suv_remote_start",
        "button.suv_remote_stop",
        "switch.suv_front_defrost_with_climate",
    ):
        domain, name = entity_id.split(".")
        er.async_get(hass).async_get_or_create(
            domain,
            "ha_kia_hyundai",
            name,
            suggested_object_id=name,
            device_id=device.id,
            config_entry=entry,
        )
    hass.states.async_set("climate.suv_climate", "off")
    hass.states.async_set("binary_sensor.suv_engine", "off")
    hass.states.async_set("lock.suv_door_lock", "locked")
    hass.states.async_set("device_tracker.suv_location", "home")


async def test_a_car_told_by_its_names(hass: HomeAssistant, pushes, usa, setup) -> None:
    await setup()
    # After it: the integration's own switches bring the real actions
    for domain, service in (("switch", "turn_on"), ("button", "press")):
        async_mock_service(hass, domain, service)
    # Choices for its next start, and stopping it
    await call(
        hass, "switch", "turn_on", entity_id="switch.suv_front_defrost_with_climate"
    )
    await call(
        hass,
        "climate",
        "set_temperature",
        entity_id="climate.suv_climate",
        temperature=70,
    )
    await call(hass, "button", "press", entity_id="button.suv_remote_stop")
    assert pushes == []
    await call(
        hass,
        "climate",
        "set_hvac_mode",
        entity_id="climate.suv_climate",
        hvac_mode="heat_cool",
    )
    await call(hass, "button", "press", entity_id="button.suv_remote_start")
    assert [p.data["title"] for p in pushes] == ["SUV: remote start"] * 2


async def test_its_engine_sensor_by_name(
    hass: HomeAssistant, pushes, usa, setup
) -> None:
    await setup()
    hass.states.async_set("binary_sensor.suv_engine", "on")
    await settle(hass)
    await settle(hass, 1000)
    assert [p.data["title"] for p in pushes] == ["SUV: remote start"]
