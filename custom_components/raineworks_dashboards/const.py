"""Constants for Raineworks Dashboards."""

DOMAIN = "raineworks_dashboards"

# Where the dashboards bundle (www/, `bun run build:integration`) is served from.
STATIC_URL = f"/{DOMAIN}"
WWW_DIR = "www"

# Options.
CONF_SERVE_BUNDLE = "serve_bundle"
CONF_HOUSEHOLD_GROUP = "household_group"
# The house settings (the dashboards' `house` option, as house.yaml writes it)
CONF_HOUSE = "house"
# How much the dashboards move (General: Animations): "full", or "reduced", as for a
# device asking for less motion, for hardware that struggles; a card's `motion` wins
CONF_MOTION = "motion"
MOTION_FULL = "full"
MOTION_REDUCED = "reduced"

# Warden (raine-works/ha-warden), when installed: its groups pick the household.
WARDEN_DOMAIN = "warden"

# Each wall panel is a subentry of this type: its device and hardware.
SUBENTRY_WALL_PANEL = "wall_panel"
CONF_DEVICE = "device_id"
CONF_STATUS_LIGHT = "status_light"
CONF_WAKE = "wake"
CONF_RELOAD = "reload"

# What the status lights follow (options): the alarm panel (else found: Alarmo's,
# else the first), doors labeled EXTERIOR_DOOR_LABEL, and a bedtime switch.
CONF_ALARM_PANEL = "alarm_panel"
CONF_BEDTIME_ENTITY = "bedtime_entity"
# Bedtime's brightness all the time, so bedtime never changes it.
CONF_STATUS_LIGHT_DIM = "status_light_dim"
EXTERIOR_DOOR_LABEL = "exterior_door"

# Bedtime (options): the rooms with a bedtime switch (areas), and when bedtime ends.
CONF_BEDTIME_ROOMS = "bedtime_rooms"
CONF_BEDTIME_ENDS = "bedtime_ends"
DEFAULT_BEDTIME_ENDS = "09:00:00"
BEDTIME_LABEL = "bedtime"

# Thermostat presets (options): whether the house has them, and the thermostats they
# set (else the dashboards'). Each preset is a subentry of this type.
CONF_THERMOSTAT_PRESETS = "thermostat_presets"
CONF_PRESET_THERMOSTATS = "preset_thermostats"
SUBENTRY_THERMOSTAT_PRESET = "thermostat_preset"
