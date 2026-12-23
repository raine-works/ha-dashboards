"""Adding the integration and its options."""

from homeassistant import config_entries
from homeassistant.core import HomeAssistant
from homeassistant.data_entry_flow import FlowResultType, InvalidData
import pytest

from custom_components.raineworks_dashboards.const import (
    CONF_HOUSE,
    CONF_HOUSEHOLD_GROUP,
    CONF_MOTION,
    CONF_SERVE_BUNDLE,
    CONF_STATUS_LIGHT_DIM,
    DOMAIN,
)


async def test_adds_one_entry(hass: HomeAssistant, setup) -> None:
    result = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert result["type"] is FlowResultType.FORM
    result = await hass.config_entries.flow.async_configure(result["flow_id"], {})
    assert result["type"] is FlowResultType.CREATE_ENTRY

    again = await hass.config_entries.flow.async_init(
        DOMAIN, context={"source": config_entries.SOURCE_USER}
    )
    assert again["type"] is FlowResultType.ABORT
    assert again["reason"] == "single_instance_allowed"


async def _open(hass: HomeAssistant, entry, step: str):
    result = await hass.config_entries.options.async_init(entry.entry_id)
    assert result["type"] is FlowResultType.MENU
    assert result["menu_options"] == [
        "general",
        "house",
        "chimes",
        "bedtime",
        "thermostat_presets",
        "laundry",
        "live_input",
    ]
    return await hass.config_entries.options.async_configure(
        result["flow_id"], {"next_step_id": step}
    )


async def test_general_without_warden(hass: HomeAssistant, setup) -> None:
    """Warden not loaded (just after a restart): no household on the form, and
    saving keeps the group already chosen rather than wiping it."""
    entry = await setup({CONF_HOUSEHOLD_GROUP: "family"})
    result = await _open(hass, entry, "general")
    assert CONF_HOUSEHOLD_GROUP not in result["data_schema"].schema
    await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SERVE_BUNDLE: False}
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_SERVE_BUNDLE] is False
    assert entry.options[CONF_HOUSEHOLD_GROUP] == "family"
    # Full motion unless asked for less
    assert entry.options[CONF_MOTION] == "full"


async def test_general_can_leave_home_assistants_theme(
    hass: HomeAssistant, setup
) -> None:
    """Every theme choice has a value (an empty one can't be picked in the UI);
    leaving Home Assistant's theme is saved as before, and a deleted theme
    starts the form on the default."""
    entry = await setup({"theme": "gone"})
    result = await _open(hass, entry, "general")
    field = next(k for k in result["data_schema"].schema if k == "theme")
    values = [o["value"] for o in result["data_schema"].schema[field].config["options"]]
    assert all(values) and field.default() == "raineworks"
    await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SERVE_BUNDLE: True, "theme": ":keep"}
    )
    await hass.async_block_till_done()
    assert entry.options["theme"] == ""
    result = await _open(hass, entry, "general")
    field = next(k for k in result["data_schema"].schema if k == "theme")
    assert field.default() == ":keep"


async def test_general_reduces_motion_for_the_dashboards(
    hass: HomeAssistant, hass_ws_client, setup
) -> None:
    entry = await setup()
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "raineworks_dashboards/info"})
    assert (await client.receive_json())["result"]["motion"] == "full"

    result = await _open(hass, entry, "general")
    await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SERVE_BUNDLE: True, CONF_MOTION: "reduced"}
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_MOTION] == "reduced"
    await client.send_json_auto_id({"type": "raineworks_dashboards/info"})
    assert (await client.receive_json())["result"]["motion"] == "reduced"


async def test_general_dims_the_status_lights(hass: HomeAssistant, setup) -> None:
    entry = await setup()
    result = await _open(hass, entry, "general")
    await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SERVE_BUNDLE: True, CONF_STATUS_LIGHT_DIM: True}
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_STATUS_LIGHT_DIM] is True


async def test_general_refuses_an_unknown_motion(hass: HomeAssistant, setup) -> None:
    entry = await setup()
    result = await _open(hass, entry, "general")
    with pytest.raises(InvalidData):
        await hass.config_entries.options.async_configure(
            result["flow_id"], {CONF_SERVE_BUNDLE: True, CONF_MOTION: "lots"}
        )


async def test_general_picks_a_warden_group(hass: HomeAssistant, warden, setup) -> None:
    entry = await setup()
    result = await _open(hass, entry, "general")
    assert CONF_HOUSEHOLD_GROUP in result["data_schema"].schema
    await hass.config_entries.options.async_configure(
        result["flow_id"], {CONF_SERVE_BUNDLE: True, CONF_HOUSEHOLD_GROUP: "g-family"}
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_HOUSEHOLD_GROUP] == "g-family"


async def test_house_and_laundry_keep_each_other_and_general(
    hass: HomeAssistant, hass_ws_client, setup
) -> None:
    entry = await setup({CONF_SERVE_BUNDLE: False})
    result = await _open(hass, entry, "house")
    await hass.config_entries.options.async_configure(
        result["flow_id"],
        {
            "announce_speaker": "media_player.kitchen",
            "thermostats": ["climate.up", "climate.down"],
            "tts_engine": "tts.piper",
            "tts_voice": " amy ",
            "tts_streaming": False,
        },
    )
    await hass.async_block_till_done()
    result = await _open(hass, entry, "laundry")
    await hass.config_entries.options.async_configure(
        result["flow_id"],
        {
            "washer_machine_state": "sensor.w_m",
            "washer_job_state": "sensor.w_j",
            "washer_time_remaining": "sensor.w_t",
        },
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_SERVE_BUNDLE] is False
    assert entry.options[CONF_HOUSE]["announce_speaker"] == "media_player.kitchen"

    # The dashboards get them in house.yaml's shape, unset values left out
    client = await hass_ws_client(hass)
    await client.send_json_auto_id({"type": "raineworks_dashboards/info"})
    house = (await client.receive_json())["result"]["house"]
    assert house == {
        "announce_speaker": "media_player.kitchen",
        "thermostats": ["climate.up", "climate.down"],
        "weather_effects": False,
        "tts": {"engine": "tts.piper", "voice": "amy", "streaming": False},
        "laundry": {
            "washer": {
                "machine_state": "sensor.w_m",
                "job_state": "sensor.w_j",
                "time_remaining": "sensor.w_t",
            }
        },
    }


async def test_weather_effects_turn_on_and_off(
    hass: HomeAssistant, hass_ws_client, setup
) -> None:
    """Off until someone turns them on; the dashboards are told either way, and the
    form shows what was saved."""
    entry = await setup()
    client = await hass_ws_client(hass)

    async def house() -> dict:
        await client.send_json_auto_id({"type": "raineworks_dashboards/info"})
        return (await client.receive_json())["result"]["house"]

    def shown(result) -> bool:
        schema = result["data_schema"].schema
        return next(k for k in schema if k == "weather_effects").default()

    assert "weather_effects" not in await house()
    for turned_on in (True, False):
        result = await _open(hass, entry, "house")
        assert shown(result) is not turned_on
        await hass.config_entries.options.async_configure(
            result["flow_id"], {"weather_effects": turned_on}
        )
        await hass.async_block_till_done()
        assert (await house())["weather_effects"] is turned_on
    assert shown(await _open(hass, entry, "house")) is False


async def test_where_a_car_can_be_controlled(
    hass: HomeAssistant, hass_ws_client, setup
) -> None:
    """Anywhere until someone limits it, which is also how the limit comes off."""
    entry = await setup()
    client = await hass_ws_client(hass)

    async def house() -> dict:
        await client.send_json_auto_id({"type": "raineworks_dashboards/info"})
        return (await client.receive_json())["result"]["house"]

    for picked in ("home", "same_zone", "anywhere"):
        result = await _open(hass, entry, "house")
        await hass.config_entries.options.async_configure(
            result["flow_id"], {"car_controls": picked}
        )
        await hass.async_block_till_done()
        expected = None if picked == "anywhere" else picked
        assert (await house()).get("car_controls") == expected
        schema = (await _open(hass, entry, "house"))["data_schema"].schema
        assert next(k for k in schema if k == "car_controls").default() == picked


async def test_music_speakers_are_picked_ordered_and_cleared(
    hass: HomeAssistant, hass_ws_client, setup
) -> None:
    """The picked speakers reach the dashboards in their order; none picked, the key
    goes, and the dashboards list every speaker again."""
    entry = await setup()
    client = await hass_ws_client(hass)

    async def saved(user_input: dict) -> dict:
        result = await _open(hass, entry, "house")
        await hass.config_entries.options.async_configure(result["flow_id"], user_input)
        await hass.async_block_till_done()
        await client.send_json_auto_id({"type": "raineworks_dashboards/info"})
        return (await client.receive_json())["result"]["house"]

    picked = ["media_player.office", "media_player.attic"]
    assert (await saved({"music_speakers": picked}))["music_speakers"] == picked
    assert "music_speakers" not in await saved({"music_speakers": []})


async def test_live_input_by_client_id(hass: HomeAssistant, setup) -> None:
    """The form edits the first live input and keeps the others; the client ID
    sensor and the URI are stored as given, and clearing both removes it."""
    other = {"name": "Tape", "uri": "x://tape"}
    entry = await setup(
        {CONF_HOUSE: {"live_inputs": [{"name": "Turntable", "uri": "x://old"}, other]}}
    )
    result = await _open(hass, entry, "live_input")
    assert result["type"] is FlowResultType.FORM
    await hass.config_entries.options.async_configure(
        result["flow_id"],
        {
            "name": " CD player ",
            "kind": "cd",
            "client_id": "sensor.a1s_sendspin_client_id",
            "signal": "binary_sensor.a1s_audio_signal",
        },
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_HOUSE]["live_inputs"] == [
        {
            "name": "CD player",
            "kind": "cd",
            "client_id": "sensor.a1s_sendspin_client_id",
            "signal": "binary_sensor.a1s_audio_signal",
        },
        other,
    ]

    result = await _open(hass, entry, "live_input")
    await hass.config_entries.options.async_configure(
        result["flow_id"], {"name": "Turntable"}
    )
    await hass.async_block_till_done()
    assert entry.options[CONF_HOUSE]["live_inputs"] == [other]


async def test_live_input_none_set(hass: HomeAssistant, setup) -> None:
    """Nothing to play: no live inputs at all, and the name falls back."""
    entry = await setup({})
    result = await _open(hass, entry, "live_input")
    await hass.config_entries.options.async_configure(result["flow_id"], {})
    await hass.async_block_till_done()
    assert entry.options[CONF_HOUSE]["live_inputs"] is None
