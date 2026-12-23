<!-- Written by scripts/docs.ts from custom_components/raineworks_dashboards/strings.json: edit that, then run `bun scripts/docs.ts`. -->

# Integration options

Settings → Devices & services → Raineworks Dashboards → **Configure**. A card's `house` option
in YAML wins over these key by key.

## General

| Option | Key | What it does |
| :--- | :--- | :--- |
| Serve the dashboards | `serve_bundle` | Load the dashboards on every page from this integration. Turn off only when you build and serve them yourself. |
| Household | `household_group` | Who the dashboards list, message and assign chores to: a Warden group's members, or everyone whose person has a device tracker. |
| Alarm panel | `alarm_panel` | The wall panels' status lights pulse red when it's triggered, amber during its delays, and show green while armed. Leave empty to use Alarmo's panel, else the first one. |
| Bedtime | `bedtime_entity` | While it's on, the status lights show at 10% (a triggered alarm stays bright); else this integration's Home Bedtime, when it has bedtime rooms. Doors labeled Exterior Door show amber while open. |
| Dim status lights | `status_light_dim` | The wall panels' status lights show at 10% all the time, not only during bedtime (a triggered alarm stays bright). |
| Theme | `theme` | The house's theme: the dashboards' and Home Assistant's whole UI (and the Companion apps' bars) for anyone who hasn't picked their own. Each person picks theirs in the dashboards' Appearance menu. |
| Animations | `motion` | Full: numbers roll to their new value, fans spin, and dialogs slide. Reduced: the dashboards draw as for a device set to reduce motion, for tablets or phones that struggle. A dashboard card's `motion` option wins for that dashboard, and a device set to reduce motion always gets less. |

## House

What the dashboards can't find on their own. A dashboard card's own `house` option wins where both set something.

| Option | Key | What it does |
| :--- | :--- | :--- |
| Announcing speaker | `announce_speaker` | Where the house's timers announce that they're done, and the Daily dialog's first speaker. |
| Weather | `weather` | Else the first weather entity. |
| Weather effects | `weather_effects` | Shows the weather outside, faintly and in motion, over the dashboards: rain, snow, wind, clouds, fog, the sun's glow or the stars, following the weather entity. Still for a device or dashboard with reduced motion, and off on a wall panel during bedtime. |
| Car controls | `car_controls` | Where the dashboards let a car be controlled (locked, started, opened): anywhere, only while it's in the Home zone, or only while it's in the same zone as the dashboard (a wall panel is at home; anyone else's is where their person is). A guard in the dashboards, not a permission: Home Assistant itself still allows it. |
| Thermostats | `thermostats` | The climate card's thermostats, in this order; else every thermostat. |
| Voice (text-to-speech) | `tts_engine` | The house's voice for the intercom's typed messages and camera talkback; else the first text-to-speech entity. |
| Voice name | `tts_voice` | Named on every call, so a change of the engine's default never changes it. |
| The voice streams | `tts_streaming` | The engine speaks an answer as it's written (Assist speaks through it itself). |
| Fallback voice | `tts_fallback` | Spoken with when the voice fails. |
| Guest Wi-Fi QR code | `guest_wifi_qr` | An image with the guest network's QR code (UniFi's), shown on the wall panels. |
| Birthdays calendar | `birthday_calendar` | Else the calendar named Birthdays. |
| Announcement speakers | `announce_speakers` | Where an announcement plays when none are named; else the announcing speaker. |
| Music speakers | `music_speakers` | The speakers the music player lists, in this order: Music Assistant's. Empty lists the ones labeled Household Speaker, or every one if none is. |
| Messages speakers | `message_speakers` | The speakers the Messages dialog offers. Only speakers that play announcements can be picked. Empty offers every one. |
| Messages TVs | `message_tvs` | The TVs the Messages dialog offers. Empty offers every TV of the Google TV by Raineworks integration. |
| Quiet from | `quiet_start` | Automated announcements stay silent from this time (10 PM if empty), and while bedtime is on. |
| Quiet until | `quiet_end` | …until this time (7 AM if empty). A person's own announcements (the intercom, the timer) always play. |
| Home dashboard | `home_path` | The Home dashboard's path (/dashboard-home/home): to-do pushes open their item there. |

## Chimes

The sound before every message. Upload your own (any audio file; the first 10 seconds are kept) and it becomes the house's chime. In a holiday's days, the holiday's sound plays instead.

| Option | Key | What it does |
| :--- | :--- | :--- |
| House chime | `chime` | Plays before every message, unless one asks for another. |
| Upload a chime | `upload` | An MP3, WAV, M4A or any audio file. It's converted to a short MP3. |
| Name | `name` | What it's called here (the file's name when empty). |
| Remove | `remove` | Chimes to delete. A message that asks for one gets the house's chime instead. |

## Bedtime

A Bedtime switch for each room picked, and Home Bedtime: every room on turns Home Bedtime on, any room off turns it off, and Home Bedtime turned on puts every room to bed. What a room's bedtime does is up to your automations (trigger on its switch); its confirm dialog lists what it turns off by label (Household Light, Household TV, Household Speaker). A room that had a bedtime toggle (an input_boolean labeled Bedtime, in that area) keeps its name and state.

| Option | Key | What it does |
| :--- | :--- | :--- |
| Bedtime rooms | `bedtime_rooms` | Each gets a Bedtime switch, in its area, labeled Bedtime. |
| Bedtime ends | `bedtime_ends` | Every room's bedtime turns off then (and so Home Bedtime). |

## Thermostat presets

One tap sets every thermostat: Home, Away, Sleep, and any you add. Each has its setpoints for Heat, Cool and Auto, and is changed, added or deleted on this integration's page, under Thermostat presets. Turning them on adds the Thermostat preset select, which the dashboards and your automations pick from; if you keep thermostats in step with an automation of your own, turn that one off.

| Option | Key | What it does |
| :--- | :--- | :--- |
| Use thermostat presets | `thermostat_presets` | Off, the presets are kept but nothing sets the thermostats. A house without any starts with Home, Away and Sleep. |
| Thermostats | `preset_thermostats` | The ones the presets set. Leave it empty for the House settings' thermostats, or every thermostat when there are none there. |

## Laundry

The washer's and dryer's sensors (SmartThings names them so). A machine with all three shows in the header while it runs.

| Option | Key | What it does |
| :--- | :--- | :--- |
| Washer machine state | `washer_machine_state` |  |
| Washer job state | `washer_job_state` |  |
| Washer time remaining | `washer_time_remaining` |  |
| Dryer machine state | `dryer_machine_state` |  |
| Dryer job state | `dryer_job_state` |  |
| Dryer time remaining | `dryer_time_remaining` |  |

## Live input

A live input music can play on any speaker, such as a turntable on a Sendspin source. Pick the sensor with its device's Sendspin client ID (the A1S firmware's "Sendspin Client ID"): the dashboards play `sendspin://audio_source/` followed by that ID, and follow the device if its ID changes. Or give a fixed Music Assistant URI instead. Clear both to remove the input.

| Option | Key | What it does |
| :--- | :--- | :--- |
| Name | `name` |  |
| Type | `kind` | What's plugged into the input. The music player shows its icon, on the corner of the cover once the song is recognised. |
| Sendspin client ID sensor | `client_id` | Wins over the URI. |
| Music Assistant URI | `uri` |  |
| Signal | `signal` | On while audio reaches the input (the record is playing); its button is off while this is unavailable. |

## Thermostat presets on the integration's page

**Add thermostat preset** on the integration's page, once the presets are on; Home, Away and Sleep come with them.

| Setting | Key | What it does |
| :--- | :--- | :--- |
| Name | `name` | As the dashboards show it. |
| Heat | `heat` | The setpoint of a thermostat in Heat. |
| Cool | `cool` | The setpoint of a thermostat in Cool. |
| Auto: heat to | `auto_low` | The low end of the range of a thermostat in Auto. |
| Auto: cool to | `auto_high` | The high end. Some thermostats refuse a range narrower than about 6 °F (3.5 °C). |

## Wall panels

**Add wall panel** on the integration's page, once per tablet.

A tablet on a wall showing a `custom:wall-panel-dashboard`. Pick its device and its status light, wake and reload are found on it; pick any of them yourself to override, or leave them out if the tablet has none.

| Setting | Key | What it does |
| :--- | :--- | :--- |
| Name | `name` | How it's named where the shared user can't say which panel it was (who armed the alarm). Use the same name as its card's `name`. |
| Device | `device_id` | The tablet's device (ROAMiQ, Fully Kiosk Browser, the Companion app…). |
| Status light | `status_light` | A light showing the house's status: the alarm, an exterior door open. |
| Wake the screen | `wake` | A button or switch that turns its screen on: pressed when the doorbell rings. |
| Reload | `reload` | A button that reloads its dashboard: pressed by the reload_panels action. |
