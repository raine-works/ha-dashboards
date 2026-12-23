"""Config and options flow for Raineworks Dashboards."""

from __future__ import annotations

from pathlib import Path
import shutil
import tempfile
from typing import Any

from homeassistant.config_entries import (
    ConfigEntry,
    ConfigFlow,
    ConfigFlowResult,
    ConfigSubentryFlow,
    OptionsFlow,
    SubentryFlowResult,
)
from homeassistant.const import UnitOfTemperature
from homeassistant.core import HomeAssistant, callback
from homeassistant.helpers.selector import (
    AreaSelector,
    AreaSelectorConfig,
    BooleanSelector,
    DeviceSelector,
    DeviceSelectorConfig,
    EntitySelector,
    EntitySelectorConfig,
    FileSelector,
    FileSelectorConfig,
    NumberSelector,
    NumberSelectorConfig,
    NumberSelectorMode,
    SelectOptionDict,
    SelectSelector,
    SelectSelectorConfig,
    SelectSelectorMode,
    TextSelector,
    TimeSelector,
)
import voluptuous as vol

from . import chimes, speech
from .const import (
    CONF_ALARM_PANEL,
    CONF_BEDTIME_ENDS,
    CONF_BEDTIME_ENTITY,
    CONF_BEDTIME_ROOMS,
    CONF_DEVICE,
    CONF_HOUSE,
    CONF_HOUSEHOLD_GROUP,
    CONF_MOTION,
    CONF_PRESET_THERMOSTATS,
    CONF_RELOAD,
    CONF_SERVE_BUNDLE,
    CONF_STATUS_LIGHT,
    CONF_STATUS_LIGHT_DIM,
    CONF_THERMOSTAT_PRESETS,
    CONF_WAKE,
    DEFAULT_BEDTIME_ENDS,
    DOMAIN,
    MOTION_FULL,
    MOTION_REDUCED,
    SUBENTRY_THERMOSTAT_PRESET,
    SUBENTRY_WALL_PANEL,
)
from .household import warden_groups
from .modules import CAR_CONTROLS, LIVE_INPUT_KINDS
from .themes import CONF_THEME, DEFAULT_THEME, KEEP_HA_THEME
from .thermostat_presets import (
    AUTO_HIGH,
    AUTO_LOW,
    OVERRIDE,
    SETPOINTS,
    UNIT,
    preset_subentries,
    setpoints_in,
)

# The household option's "no group" choice: every person with a device tracker
TRACKERS = "__trackers__"
# The theme option's "leave Home Assistant's" choice in the form (saved as
# KEEP_HA_THEME, ""; a dropdown can't pick an empty value)
KEEP_CHOICE = ":keep"


class DashboardsConfigFlow(ConfigFlow, domain=DOMAIN):
    """Add the dashboards. Everything else is in the options."""

    VERSION = 1

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Confirm setup."""
        if user_input is not None:
            return self.async_create_entry(title="Raineworks Dashboards", data={})
        return self.async_show_form(step_id="user")

    @classmethod
    @callback
    def async_get_supported_subentry_types(
        cls, config_entry: ConfigEntry
    ) -> dict[str, type[ConfigSubentryFlow]]:
        """Wall panels, each with its hardware, and thermostat presets."""
        return {
            SUBENTRY_WALL_PANEL: WallPanelSubentryFlow,
            SUBENTRY_THERMOSTAT_PRESET: ThermostatPresetSubentryFlow,
        }

    @staticmethod
    @callback
    def async_get_options_flow(config_entry: ConfigEntry) -> OptionsFlow:
        """The options: where the bundle comes from, and who the household is."""
        return DashboardsOptionsFlow()


class DashboardsOptionsFlow(OptionsFlow):
    """General (the bundle, the household, what the status lights follow), the house
    (what discovery can't tell), the chimes, bedtime, the thermostat presets, the
    laundry and the live input."""

    async def async_step_init(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Which part to change."""
        return self.async_show_menu(
            step_id="init",
            menu_options=[
                "general",
                "house",
                "chimes",
                "bedtime",
                "thermostat_presets",
                "laundry",
                "live_input",
            ],
        )

    def _save(self, changes: dict[str, Any]) -> ConfigFlowResult:
        return self.async_create_entry(data={**self.config_entry.options, **changes})

    def _house(self) -> dict[str, Any]:
        return dict(self.config_entry.options.get(CONF_HOUSE) or {})

    async def async_step_general(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """The bundle, the theme, animations, the household, the status lights."""
        options = self.config_entry.options
        if user_input is not None:
            changes: dict[str, Any] = {
                CONF_SERVE_BUNDLE: user_input[CONF_SERVE_BUNDLE],
                CONF_MOTION: user_input.get(CONF_MOTION, MOTION_FULL),
                CONF_ALARM_PANEL: user_input.get(CONF_ALARM_PANEL),
                CONF_BEDTIME_ENTITY: user_input.get(CONF_BEDTIME_ENTITY),
                CONF_STATUS_LIGHT_DIM: user_input.get(CONF_STATUS_LIGHT_DIM, False),
            }
            # Only what the form showed: the theme and the household aren't on it
            # while the themes or Warden haven't loaded (just after a restart), and
            # saving then mustn't wipe them
            if CONF_THEME in user_input:
                theme = user_input[CONF_THEME]
                changes[CONF_THEME] = KEEP_HA_THEME if theme == KEEP_CHOICE else theme
            if CONF_HOUSEHOLD_GROUP in user_input:
                group = user_input[CONF_HOUSEHOLD_GROUP]
                changes[CONF_HOUSEHOLD_GROUP] = None if group == TRACKERS else group
            return self._save(changes)

        schema: dict[Any, Any] = {
            vol.Required(
                CONF_SERVE_BUNDLE, default=options.get(CONF_SERVE_BUNDLE, True)
            ): BooleanSelector(),
        }
        # The house theme: Home Assistant's default, for anyone without their own
        themes = self.hass.data.get(f"{DOMAIN}_themes")
        if themes is not None:
            choices = [
                SelectOptionDict(value=t["id"], label=t["name"])
                for t in [
                    *themes.presets,
                    *(t for t in themes.custom if t.get("owner") is None),
                ]
            ]
            # A value of its own: Home Assistant's dropdown takes "" as no pick
            choices.append(
                SelectOptionDict(
                    value=KEEP_CHOICE, label="Leave Home Assistant's theme"
                )
            )
            saved = options.get(CONF_THEME, DEFAULT_THEME)
            current = KEEP_CHOICE if saved == KEEP_HA_THEME else saved
            # A theme since deleted: the default, so the form can still be saved
            if current not in {c["value"] for c in choices}:
                current = DEFAULT_THEME
            schema[vol.Required(CONF_THEME, default=current)] = SelectSelector(
                SelectSelectorConfig(options=choices, mode=SelectSelectorMode.DROPDOWN)
            )
        # How much the dashboards move: less for hardware that struggles (a card's own
        # `motion` option wins, and a device asking for less motion always gets it)
        schema[
            vol.Required(CONF_MOTION, default=options.get(CONF_MOTION, MOTION_FULL))
        ] = SelectSelector(
            SelectSelectorConfig(
                options=[
                    SelectOptionDict(value=MOTION_FULL, label="Full"),
                    SelectOptionDict(value=MOTION_REDUCED, label="Reduced"),
                ],
                mode=SelectSelectorMode.LIST,
            )
        )
        groups = warden_groups(self.hass)
        if groups is not None:
            choices = [SelectOptionDict(value=TRACKERS, label="Everyone with a phone")]
            choices += [
                SelectOptionDict(value=group_id, label=name)
                for group_id, name in sorted(groups.items(), key=lambda g: g[1])
            ]
            current = options.get(CONF_HOUSEHOLD_GROUP)
            schema[
                vol.Required(
                    CONF_HOUSEHOLD_GROUP,
                    default=current if current in groups else TRACKERS,
                )
            ] = SelectSelector(
                SelectSelectorConfig(options=choices, mode=SelectSelectorMode.DROPDOWN)
            )
        # What the wall panels' status lights follow (doors: the Exterior Door label)
        for key, domains in (
            (CONF_ALARM_PANEL, ["alarm_control_panel"]),
            (CONF_BEDTIME_ENTITY, ["input_boolean", "switch", "binary_sensor"]),
        ):
            schema[vol.Optional(key, description=_suggested(options.get(key)))] = (
                EntitySelector(EntitySelectorConfig(domain=domains))
            )
        schema[
            vol.Required(
                CONF_STATUS_LIGHT_DIM, default=options.get(CONF_STATUS_LIGHT_DIM, False)
            )
        ] = BooleanSelector()
        return self.async_show_form(step_id="general", data_schema=vol.Schema(schema))

    async def async_step_house(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """What discovery can't tell: the announcing speaker, the voice…"""
        house = self._house()
        tts = house.get("tts") or {}
        if user_input is not None:
            house.update(
                {
                    key: user_input.get(key)
                    for key in (
                        "announce_speaker",
                        "weather",
                        "guest_wifi_qr",
                        "birthday_calendar",
                    )
                }
            )
            house["thermostats"] = user_input.get("thermostats") or None
            house["announce_speakers"] = user_input.get("announce_speakers") or None
            for key in ("music_speakers", "message_speakers", "message_tvs"):
                house[key] = user_input.get(key) or None
            house["weather_effects"] = bool(user_input.get("weather_effects"))
            # Anywhere is what no setting means
            controls = user_input.get("car_controls")
            house["car_controls"] = controls if controls != "anywhere" else None
            house["home_path"] = (user_input.get("home_path") or "").strip() or None
            for key in ("quiet_start", "quiet_end"):
                house[key] = user_input.get(key) or None
            house["tts"] = {
                "engine": user_input.get("tts_engine"),
                "voice": (user_input.get("tts_voice") or "").strip() or None,
                "streaming": bool(user_input.get("tts_streaming")),
                "fallback": user_input.get("tts_fallback"),
            }
            return self._save({CONF_HOUSE: house})

        def entity(
            key: str, domain: str, value: Any = None, multiple: bool = False
        ) -> dict[Any, Any]:
            return {
                vol.Optional(
                    key,
                    description=_suggested(
                        value if value is not None else house.get(key)
                    ),
                ): (
                    EntitySelector(
                        EntitySelectorConfig(domain=domain, multiple=multiple)
                    )
                )
            }

        current = house.get("car_controls")
        schema: dict[Any, Any] = {
            **entity("announce_speaker", "media_player"),
            **entity(
                "announce_speakers",
                "media_player",
                house.get("announce_speakers"),
                multiple=True,
            ),
            # Which the music player lists, in this order (none = every one of Music
            # Assistant's, or the labeled ones)
            vol.Optional(
                "music_speakers", description=_suggested(house.get("music_speakers"))
            ): EntitySelector(
                EntitySelectorConfig(
                    filter={
                        "domain": "media_player",
                        "integration": "music_assistant",
                    },
                    multiple=True,
                )
            ),
            # Which the Messages dialog offers: only players that announce, and
            # Raineworks TV's TVs (none = every one)
            vol.Optional(
                "message_speakers",
                description=_suggested(house.get("message_speakers")),
            ): EntitySelector(
                EntitySelectorConfig(
                    filter={
                        "domain": "media_player",
                        "supported_features": [
                            "media_player.MediaPlayerEntityFeature.MEDIA_ANNOUNCE"
                        ],
                    },
                    multiple=True,
                )
            ),
            vol.Optional(
                "message_tvs", description=_suggested(house.get("message_tvs"))
            ): EntitySelector(
                EntitySelectorConfig(
                    filter={"domain": "media_player", "integration": "googletv"},
                    multiple=True,
                )
            ),
            vol.Optional(
                "quiet_start", description=_suggested(house.get("quiet_start"))
            ): (TimeSelector()),
            vol.Optional("quiet_end", description=_suggested(house.get("quiet_end"))): (
                TimeSelector()
            ),
            **entity("weather", "weather"),
            # Drawn over the dashboards: decoration, so only once it's asked for
            vol.Optional(
                "weather_effects", default=bool(house.get("weather_effects"))
            ): BooleanSelector(),
            # A guard against controlling a car that isn't here
            vol.Optional(
                "car_controls",
                default=current if current in CAR_CONTROLS else CAR_CONTROLS[0],
            ): SelectSelector(
                SelectSelectorConfig(
                    options=list(CAR_CONTROLS),
                    mode=SelectSelectorMode.DROPDOWN,
                    translation_key="car_controls",
                )
            ),
            **entity("thermostats", "climate", house.get("thermostats"), multiple=True),
            **entity("tts_engine", "tts", tts.get("engine")),
            vol.Optional(
                "tts_voice", description=_suggested(tts.get("voice"))
            ): TextSelector(),
            vol.Optional(
                "tts_streaming", default=bool(tts.get("streaming"))
            ): BooleanSelector(),
            **entity("tts_fallback", "tts", tts.get("fallback")),
            vol.Optional("home_path", description=_suggested(house.get("home_path"))): (
                TextSelector()
            ),
            **entity("guest_wifi_qr", "image"),
            **entity("birthday_calendar", "calendar"),
        }
        return self.async_show_form(step_id="house", data_schema=vol.Schema(schema))

    async def async_step_chimes(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """The house's chimes: upload one (it becomes the house's chime), pick
        which plays before a message, or remove some."""
        options = self.config_entry.options
        names: dict[str, str] = dict(options.get(chimes.CONF_CHIMES) or {})
        current = options.get(chimes.CONF_CHIME) or chimes.OURS
        errors: dict[str, str] = {}
        if user_input is not None:
            chosen = user_input.get(chimes.CONF_CHIME) or chimes.OURS
            # Removed only once the upload (if any) worked: a failed form keeps them
            removed = [c for c in user_input.get("remove") or [] if c in names]
            for chime in removed:
                names.pop(chime)
            if upload := user_input.get("upload"):
                try:
                    # A removed chime's id stays taken: its file goes after this
                    added = await self._add_chime(
                        upload,
                        (user_input.get("name") or "").strip(),
                        set(names) | set(removed),
                    )
                except chimes.ChimeError as err:
                    errors["upload"] = err.reason
                else:
                    names[added[0]] = added[1]
                    chosen = added[0]
            if errors:
                names.update({c: options[chimes.CONF_CHIMES][c] for c in removed})
            else:
                for chime in removed:
                    await chimes.remove_chime(self.hass, chime)
                return self._save(
                    {
                        chimes.CONF_CHIMES: names,
                        chimes.CONF_CHIME: chosen if chosen in names else None,
                    }
                )
        choices = [
            # A value of its own: Home Assistant's dropdown takes "" as no pick
            SelectOptionDict(value=chimes.OURS, label="Raineworks chime"),
            *(
                SelectOptionDict(value=chime, label=name)
                for chime, name in sorted(names.items(), key=lambda i: i[1].lower())
            ),
        ]
        schema: dict[Any, Any] = {
            vol.Optional(
                chimes.CONF_CHIME,
                default=current if current in names else chimes.OURS,
            ): SelectSelector(
                SelectSelectorConfig(options=choices, mode=SelectSelectorMode.DROPDOWN)
            ),
            vol.Optional("upload"): FileSelector(FileSelectorConfig(accept="audio/*")),
            vol.Optional("name"): TextSelector(),
        }
        if names:
            schema[vol.Optional("remove", default=[])] = SelectSelector(
                SelectSelectorConfig(options=choices[1:], multiple=True)
            )
        return self.async_show_form(
            step_id="chimes", data_schema=vol.Schema(schema), errors=errors
        )

    async def _add_chime(
        self, file_id: str, name: str, taken: set[str]
    ) -> tuple[str, str]:
        """Convert an uploaded file into a chime; its id and name."""
        folder = Path(await self.hass.async_add_executor_job(tempfile.mkdtemp))
        try:
            source = folder / "upload"
            original = await self.hass.async_add_executor_job(
                _take_upload, self.hass, file_id, source
            )
            label = name or Path(original).stem.replace("_", " ").strip() or "Chime"
            chime = chimes.chime_id(label, taken)
            await chimes.save_chime(
                self.hass,
                speech.ffmpeg_binary(self.hass),
                source,
                chimes.chimes_dir(self.hass) / f"{chime}.mp3",
            )
            return chime, label[:60]
        finally:
            await self.hass.async_add_executor_job(shutil.rmtree, folder, True)

    async def async_step_bedtime(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """The rooms with a bedtime switch, and when bedtime ends."""
        options = self.config_entry.options
        if user_input is not None:
            return self._save(
                {
                    CONF_BEDTIME_ROOMS: user_input.get(CONF_BEDTIME_ROOMS) or [],
                    CONF_BEDTIME_ENDS: user_input.get(
                        CONF_BEDTIME_ENDS, DEFAULT_BEDTIME_ENDS
                    ),
                }
            )
        schema = {
            vol.Optional(
                CONF_BEDTIME_ROOMS,
                description=_suggested(options.get(CONF_BEDTIME_ROOMS)),
            ): AreaSelector(AreaSelectorConfig(multiple=True)),
            vol.Required(
                CONF_BEDTIME_ENDS,
                default=options.get(CONF_BEDTIME_ENDS, DEFAULT_BEDTIME_ENDS),
            ): TimeSelector(),
        }
        return self.async_show_form(step_id="bedtime", data_schema=vol.Schema(schema))

    async def async_step_thermostat_presets(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """Whether the house has thermostat presets, and which thermostats they set."""
        options = self.config_entry.options
        if user_input is not None:
            return self._save(
                {
                    CONF_THERMOSTAT_PRESETS: user_input[CONF_THERMOSTAT_PRESETS],
                    CONF_PRESET_THERMOSTATS: user_input.get(CONF_PRESET_THERMOSTATS)
                    or [],
                }
            )
        schema = {
            vol.Required(
                CONF_THERMOSTAT_PRESETS,
                default=bool(options.get(CONF_THERMOSTAT_PRESETS)),
            ): BooleanSelector(),
            vol.Optional(
                CONF_PRESET_THERMOSTATS,
                description=_suggested(options.get(CONF_PRESET_THERMOSTATS)),
            ): EntitySelector(EntitySelectorConfig(domain="climate", multiple=True)),
        }
        return self.async_show_form(
            step_id="thermostat_presets", data_schema=vol.Schema(schema)
        )

    async def async_step_laundry(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """The washer's and dryer's machine state, job state, time remaining."""
        house = self._house()
        laundry = house.get("laundry") or {}
        if user_input is not None:
            house["laundry"] = {
                machine: {
                    part: user_input.get(f"{machine}_{part}") for part in LAUNDRY_PARTS
                }
                for machine in ("washer", "dryer")
            }
            return self._save({CONF_HOUSE: house})
        schema = {
            vol.Optional(
                f"{machine}_{part}",
                description=_suggested((laundry.get(machine) or {}).get(part)),
            ): EntitySelector(EntitySelectorConfig(domain="sensor"))
            for machine in ("washer", "dryer")
            for part in LAUNDRY_PARTS
        }
        return self.async_show_form(step_id="laundry", data_schema=vol.Schema(schema))

    async def async_step_live_input(
        self, user_input: dict[str, Any] | None = None
    ) -> ConfigFlowResult:
        """The live input music can play (a turntable): its name, what it is,
        the sensor with its device's Sendspin client ID (or a fixed Music Assistant
        URI), and its signal.
        Edits the first of the house's live inputs and keeps any others."""
        house = self._house()
        inputs = [i for i in house.get("live_inputs") or [] if isinstance(i, dict)]
        current = inputs[0] if inputs else {}
        if user_input is not None:
            edited = {
                "name": (user_input.get("name") or "").strip() or "Turntable",
                "kind": user_input.get("kind") or None,
                "client_id": user_input.get("client_id") or None,
                "uri": (user_input.get("uri") or "").strip() or None,
                "signal": user_input.get("signal") or None,
            }
            edited = {key: value for key, value in edited.items() if value is not None}
            rest = inputs[1:]
            playable = "client_id" in edited or "uri" in edited
            house["live_inputs"] = ([edited] if playable else []) + rest or None
            return self._save({CONF_HOUSE: house})
        schema = {
            vol.Optional(
                "name", description=_suggested(current.get("name") or "Turntable")
            ): TextSelector(),
            vol.Optional(
                "kind", description=_suggested(current.get("kind") or "turntable")
            ): SelectSelector(
                SelectSelectorConfig(
                    options=[
                        SelectOptionDict(value=kind, label=LIVE_INPUT_LABELS[kind])
                        for kind in LIVE_INPUT_KINDS
                    ],
                    mode=SelectSelectorMode.DROPDOWN,
                )
            ),
            vol.Optional(
                "client_id", description=_suggested(current.get("client_id"))
            ): EntitySelector(EntitySelectorConfig(domain="sensor")),
            vol.Optional("uri", description=_suggested(current.get("uri"))): (
                TextSelector()
            ),
            vol.Optional("signal", description=_suggested(current.get("signal"))): (
                EntitySelector(EntitySelectorConfig(domain="binary_sensor"))
            ),
        }
        return self.async_show_form(
            step_id="live_input", data_schema=vol.Schema(schema)
        )


# What's plugged into a live input, as its form names it
LIVE_INPUT_LABELS = {
    "turntable": "Turntable",
    "cd": "CD player",
    "cassette": "Tape deck",
    "radio": "Radio",
    "computer": "Computer",
    "other": "Something else",
}

LAUNDRY_PARTS = ("machine_state", "job_state", "time_remaining")


def _take_upload(hass: HomeAssistant, file_id: str, dest: Path) -> str:
    """Copy Home Assistant's uploaded file to `dest` (in the executor: it removes
    its own copy as the context ends); the name it was uploaded with."""
    # Loaded only to take an upload (the options' Chimes step)
    from homeassistant.components.file_upload import (  # noqa: PLC0415
        process_uploaded_file,
    )

    with process_uploaded_file(hass, file_id) as path:
        shutil.copyfile(path, dest)
        return path.name


def _suggested(value: Any) -> dict[str, Any]:
    return {"suggested_value": value}


def _panel_schema(data: dict[str, Any]) -> vol.Schema:
    """A wall panel's form: its name and device; its hardware only to override."""

    def suggested(key: str) -> dict[str, Any]:
        return {"suggested_value": data.get(key)}

    return vol.Schema(
        {
            vol.Required("name", default=data.get("name", "")): TextSelector(),
            vol.Optional(CONF_DEVICE, description=suggested(CONF_DEVICE)): (
                DeviceSelector(DeviceSelectorConfig())
            ),
            vol.Optional(CONF_STATUS_LIGHT, description=suggested(CONF_STATUS_LIGHT)): (
                EntitySelector(EntitySelectorConfig(domain="light"))
            ),
            vol.Optional(CONF_WAKE, description=suggested(CONF_WAKE)): EntitySelector(
                EntitySelectorConfig(domain=["button", "switch"])
            ),
            vol.Optional(CONF_RELOAD, description=suggested(CONF_RELOAD)): (
                EntitySelector(EntitySelectorConfig(domain="button"))
            ),
        }
    )


def _panel_data(user_input: dict[str, Any]) -> dict[str, Any]:
    return {
        key: user_input.get(key)
        for key in (CONF_DEVICE, CONF_STATUS_LIGHT, CONF_WAKE, CONF_RELOAD)
    }


class WallPanelSubentryFlow(ConfigSubentryFlow):
    """Add or change a wall panel: its name, device and hardware."""

    def _name_error(self, name: str, keep: str | None = None) -> str | None:
        """Why a panel can't have this name: blank, or another panel's (a card
        finds its panel by name, so two of one name would be one panel)."""
        if not name:
            return "name_blank"
        taken = {
            sub.title.casefold()
            for sub in self._get_entry().subentries.values()
            if sub.subentry_type == SUBENTRY_WALL_PANEL and sub.subentry_id != keep
        }
        return "name_taken" if name.casefold() in taken else None

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Add one."""
        errors: dict[str, str] = {}
        if user_input is not None:
            name = user_input["name"].strip()
            if error := self._name_error(name):
                errors["name"] = error
            else:
                return self.async_create_entry(title=name, data=_panel_data(user_input))
        return self.async_show_form(
            step_id="user",
            data_schema=_panel_schema(user_input or {}),
            errors=errors,
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Change one."""
        subentry = self._get_reconfigure_subentry()
        errors: dict[str, str] = {}
        if user_input is not None:
            name = user_input["name"].strip()
            if error := self._name_error(name, keep=subentry.subentry_id):
                errors["name"] = error
            else:
                return self.async_update_and_abort(
                    self._get_entry(),
                    subentry,
                    title=name,
                    data=_panel_data(user_input),
                )
        return self.async_show_form(
            step_id="reconfigure",
            data_schema=_panel_schema(
                user_input or {"name": subentry.title, **subentry.data}
            ),
            errors=errors,
        )


class ThermostatPresetSubentryFlow(ConfigSubentryFlow):
    """Add or change a thermostat preset: its name, and its setpoints for each mode."""

    def _schema(self, data: dict[str, Any]) -> vol.Schema:
        """The form, in Home Assistant's temperature unit."""
        unit = self.hass.config.units.temperature_unit
        low, high = (4, 38) if unit == UnitOfTemperature.CELSIUS else (40, 100)
        degrees = NumberSelector(
            NumberSelectorConfig(
                min=low,
                max=high,
                step=0.5,
                unit_of_measurement=unit,
                mode=NumberSelectorMode.BOX,
            )
        )
        return vol.Schema(
            {
                vol.Required("name", default=data.get("name", "")): TextSelector(),
                **{
                    vol.Required(key, default=data.get(key, vol.UNDEFINED)): degrees
                    for key in SETPOINTS
                },
            }
        )

    def _errors(
        self, name: str, user_input: dict[str, Any], keep: str | None = None
    ) -> dict[str, str]:
        """What's wrong with a preset, by field: a name that's blank, another
        preset's or Override's (they're one select's options), or an Auto range
        that isn't one."""
        errors = {}
        taken = {OVERRIDE} | {
            sub.title.casefold()
            for sub in preset_subentries(self._get_entry())
            if sub.subentry_id != keep
        }
        if not name:
            errors["name"] = "name_blank"
        elif name.casefold() in taken:
            errors["name"] = "name_taken"
        if user_input[AUTO_LOW] >= user_input[AUTO_HIGH]:
            errors[AUTO_HIGH] = "range"
        return errors

    def _data(self, user_input: dict[str, Any]) -> dict[str, Any]:
        return {
            **{key: user_input[key] for key in SETPOINTS},
            UNIT: self.hass.config.units.temperature_unit,
        }

    async def async_step_user(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Add one."""
        if not self._get_entry().options.get(CONF_THERMOSTAT_PRESETS):
            return self.async_abort(reason="presets_off")
        errors: dict[str, str] = {}
        if user_input is not None:
            name = user_input["name"].strip()
            if not (errors := self._errors(name, user_input)):
                return self.async_create_entry(title=name, data=self._data(user_input))
        return self.async_show_form(
            step_id="user", data_schema=self._schema(user_input or {}), errors=errors
        )

    async def async_step_reconfigure(
        self, user_input: dict[str, Any] | None = None
    ) -> SubentryFlowResult:
        """Change one."""
        subentry = self._get_reconfigure_subentry()
        errors: dict[str, str] = {}
        if user_input is not None:
            name = user_input["name"].strip()
            errors = self._errors(name, user_input, keep=subentry.subentry_id)
            if not errors:
                return self.async_update_and_abort(
                    self._get_entry(),
                    subentry,
                    title=name,
                    data=self._data(user_input),
                )
        unit = self.hass.config.units.temperature_unit
        current = {"name": subentry.title, **setpoints_in(subentry.data, unit)}
        return self.async_show_form(
            step_id="reconfigure",
            data_schema=self._schema(user_input or current),
            errors=errors,
        )
