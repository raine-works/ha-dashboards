# The cards

The dashboards are made to replace Home Assistant's own interface, and the two cards below are whole
dashboards: put one in a `panel: true` view, alone. For a house that only wants a part of them, the
[section cards](#section-cards-your-own-layout) are the same parts one at a time, to place among its own
cards. What each part does, with pictures, is in [Features](features.md).

## `custom:home-dashboard`

For desktops, laptops and phones (the Companion app included).

![The Home dashboard in light mode](images/home-light.png)

- **Wide screens** (1024px and up): the header over Lighting, Security and Climate side by side,
  each column scrolling on its own. The header has three parts: the status (time, date, weather, and
  chips for open doors, notices, laundry, robot vacuums and cars only while there are some), who's home (people and pets),
  and three quick actions, Assist, Cameras and Music (after a panel's Timers), with To-do, Daily,
  Messages, TVs, Vacuum, Cars and Energy in More, which shows the to-do count.
- **Lighting is rooms first**: a tile per room, by floor (what's on, its scene), in equal columns.
  A tap on a room opens it: its lights' switch at the top, then its scenes, colors, bedtime and a row
  per light; a light that's off shows only its name until it's on.
- **Security is the alarm, then doors and garage doors**: the alarm's state at a glance (its Disarm
  quiet while the house is safe, red only while it's going off), then a row per door and garage door
  with its state in words (amber only when something's open or unlocked) and a button saying what a
  tap does (Unlock, Lock, Open, Close).
- **Climate is a line per thing**: each thermostat zone (its mode, the temperature inside, the
  setpoint between − and +; a tap opens its mode), scent diffuser (on or off and the fragrance, Quick
  scent), curtain (open and close as icons, Open all / Close all for several; a tap opens its
  position) and fan (a switch; a tap opens its speed, Oscillate and presets). Curtains and fans are
  listed by floor, as the lights are, each named with its room; one in no area on a floor is under Other.
- **Phones and portrait tablets**: a header with the greeting, weather and the house's status, and
  a tab bar: Lights, Security, Assist (the voice button, in the middle), Climate, Music. Cameras
  open from Security.
- Home Assistant's toolbar is hidden (the card's header has a button for the sidebar).
- No scrollbars: lists and columns scroll by touch, wheel or keyboard without a bar, and the page's
  own is hidden while a dashboard is on it.
- Weather effects, when the house has them on, show over it ([Weather effects](#weather-effects)).
- Links: `?view=security` (or `lights`, `climate`, `music`, `cameras`) opens a tab, `?camera=<entity>`
  opens a camera (add `&event=<UniFi Protect event id>`, a doorbell ring's `event_id`, to open that
  event's clip once it's over and the live view only while it's still happening), `?brief=1` the daily brief, `?todo=<list>&item=<uid>` a to-do item, `?vacuum=<entity>`
  a robot vacuum (its problem push opens it).

| Option | | |
| :--- | :--- | :--- |
| `color_scheme` | `auto` (default), `light`, `dark` | `auto` follows Home Assistant's theme mode; the card's Appearance dialog sets that |
| `theme` | a theme id | This dashboard in that theme whatever's picked ([Themes](themes.md)) |
| `motion` | `full`, `reduced` | `reduced` for a device that struggles: numbers change without rolling, nothing spins or pulses, dialogs don't slide. Else the integration's Animations option (General), `full` by default; a device set to reduce motion always gets less |
| `house` | see below | House settings, over the integration's |


## `custom:wall-panel-dashboard`

For a tablet on the wall. See [Wall panels](wall-panels.md).

![A wall panel](images/wall-panel.png)

| Option | | |
| :--- | :--- | :--- |
| `name` | text | The panel's name ("Kitchen wall panel"): where an alarm was armed or disarmed when the tablet's user is shared |
| `floor` | a floor id | Its floor's lights, curtains and fans first |
| `timer` | `true` | The house's timers in the header: the next one's countdown, and all of them in its dialog ([Timers](#timers)) |
| `color_scheme` | `dark` (default), `light`, `auto` | |
| `theme` | a theme id | This panel in that theme ([Themes](themes.md)) |
| `night` | `false` | Never dims for Home Bedtime ([At night](wall-panels.md#at-night)); else it does |
| `motion` | `full`, `reduced` | `reduced` for a tablet that struggles, as for the Home card |
| `house` | see below | |

## Section cards: your own layout

The whole dashboards above are the way to use them; for a dashboard of your own that only wants some
parts, each part is also a card, for Home Assistant's **sections** view (or any view), beside any other card. Edit a dashboard → **Add card** →
**By card**, and search for *Raineworks*; Home Assistant shows each with a live preview.

| Card | | Options |
| :--- | :--- | :--- |
| `custom:raineworks-header` | The clock, weather, who's home and what the house is doing, with the daily brief, messages, to-dos and TVs a tap away: the wall panels' header where the card is about 1000px wide or more (a section spanning the view), the phone's narrower | |
| `custom:raineworks-lighting` | Every light and scene by floor and room | `title` (default Lighting); `floor`: a floor id whose rooms come first (without one, every floor, top first) |
| `custom:raineworks-security` | The alarm, locks with their doors, garage doors and the cameras | `cameras: false` leaves the cameras out (beside a Cameras card) |
| `custom:raineworks-climate` | Thermostats, scent diffusers, and curtains, blinds and fans by floor | `floor`: a floor id whose curtains and fans come first (without one, every floor, top first) |
| `custom:raineworks-music` | Music Assistant: now playing, browse and search, the queue and speaker groups | |
| `custom:raineworks-cameras` | Every camera's snapshot, each opening its live view and clips | |
| `custom:raineworks-cars` | A row per car: its charge or fuel, range and place, each opening its controls and map ([Cars](#cars)) | |

Every one also takes `color_scheme`, `theme`, `motion` and `house`, as the whole dashboards do.

```yaml
type: sections
max_columns: 3
sections:
  - type: grid
    column_span: 3
    cards:
      - type: custom:raineworks-header
  - type: grid
    cards:
      - type: custom:raineworks-lighting
        floor: main_floor
  - type: grid
    cards:
      - type: custom:raineworks-security
        cameras: false
      - type: custom:raineworks-cameras
  - type: grid
    cards:
      - type: custom:raineworks-climate
      - type: weather-forecast # any of Home Assistant's own cards, in between
        entity: weather.home
```

- **They fit their column.** A card lays itself out for its own width, not the screen's: Lighting in a
  phone-wide column on a desktop shows its rooms two across, as on a phone. Dialogs still open for the
  screen (centered on a desktop, a sheet from the bottom on a phone).
- **Home Assistant's own chrome stays**: its toolbar, sidebar and page scrolling, unlike the whole
  dashboards, and each card is as tall as its content.
- **Light on the page**: every card on it shares one parsed stylesheet, so the CSS is parsed and kept
  once however many cards there are.
- **Once per page**: the toasts (a door opened, the doorbell, the alarm), the doorbell's live view, the
  Assist glow and the connection banner come from one card, whichever is first on the page, however many
  there are.
- **A part this house hasn't** says so instead of showing nothing ("Music needs the Music Assistant
  integration"), as does one turned off in the house settings.

## The `house` settings

What discovery can't tell. Most are also in the integration's options ([reference](reference/options.md));
the card's `house` option wins key by key, so YAML can override a setting for one dashboard. Share
one file between your dashboards with `house: !include ../house.yaml`.

```yaml
house:
  announce_speaker: media_player.kitchen      # the timers, the daily brief's first pick
  music_speakers: [media_player.kitchen]      # the music player's speakers, in this order (else the labeled ones, or every one)
  message_speakers: [media_player.kitchen]    # the Messages dialog's speakers (else every one that announces)
  message_tvs: [media_player.den_tv]          # the Messages dialog's TVs (else every Google TV)
  weather: weather.home                       # else the first weather entity
  alarm_panel: alarm_control_panel.alarmo     # else Alarmo's, else the first
  weather_effects: true                       # the weather outside over the dashboards, faintly (off by default)
  car_controls: home                          # where a car can be controlled: anywhere (the default), home or same_zone
  thermostats:                                # else every visible thermostat
    - entity: climate.main_floor
      name: Main Floor
  laundry:
    washer: { machine_state: sensor.washer_machine_state, job_state: sensor.washer_job_state, time_remaining: sensor.washer_completion_time }
    dryer: { machine_state: sensor.dryer_machine_state, job_state: sensor.dryer_job_state, time_remaining: sensor.dryer_completion_time }
  guest_wifi_qr: image.guest_wifi_qr_code     # the UniFi integration's QR code for the guest network
  birthday_calendar: calendar.birthdays       # else the calendar named "Birthdays"
  tts:
    engine: tts.home_voice                    # else the first tts entity
    voice: nova
    streaming: true                           # an engine that speaks while the answer is written
    fallback: tts.google_translate_en_com
  live_inputs:                                # inputs a speaker can play (a turntable)
    - name: Turntable
      kind: turntable                                 # its icon and words: turntable (the default), cd, cassette, radio, computer or other
      client_id: sensor.turntable_sendspin_client_id  # the device's Sendspin client ID: plays sendspin://audio_source/<it>
      signal: binary_sensor.turntable_signal
    - name: Tape
      kind: cassette
      uri: sendspin://audio_source/abc123             # or a fixed Music Assistant URI
  bedtime_routines:                           # a room's bedtime extras, beyond what its labels say
    switch.bedroom_bedtime:
      zone: Bedroom and Bath                    # its name in the dialog; an entry without one is ignored
      steps:
        - { kind: fan, text: Turns the fan on, actions: [fan.turn_on] }
  modules:                                    # turn a feature off
    holidays: false
```

- Every key is optional. A value of the wrong shape is ignored, never an error, so check that what
  you set shows up.
- A bedtime step's `kind` sets its icon: `rooms`, `lights`, `media`, `speaker`, `fan`, `covers`,
  `locks`, `climate`, `alert` or `panels`. Its `actions` name the actions your automation runs, so a
  test can check the list stays true.
- A live input's `kind` is what's plugged into it (**Type** in the integration's Live input options). Music shows its
  icon, turning for a turntable or a CD player; once Music Assistant names the song (its Song Recognition provider),
  the cover, title and artist show, with the icon on the cover's corner.
- Module ids are in [Modules](reference/modules.md).

## Weather effects

![Snow falling faintly over the Home dashboard](images/weather-effects.webp)

The weather outside, drawn faintly and in motion over a whole dashboard: rain, a downpour, snow, sleet,
hail, wind, clouds, fog, the sun's glow, the stars, and thunderstorms: faint flashes of lightning at
random, over heavy rain when it's raining too. All of them are silent. They follow the weather entity as it changes.

![A thunderstorm: a flash of lightning over the rain](images/weather-lightning.webp)

| Pouring | Windy | A clear night |
| --- | --- | --- |
| ![Heavy rain, falling at a slant](images/weather-rain.webp) | ![A gust of wind](images/weather-wind.webp) | ![Stars](images/weather-night.webp) |

- **On and off**: Settings → Devices & services → Raineworks Dashboards → Configure → **House** →
  **Weather effects**. Off by default. A card's `house: { weather_effects: false }` (or `true`) wins for
  that dashboard.
- **What they follow**: the entity's condition; its wind speed and bearing (rain and snow lean with the
  wind, as on a map with north at the top, and from 30 km/h gusts of wind blow whatever the
  condition, each drawn as it goes and none alike, with a few leaves when nothing is falling); its cloud coverage; and the sun, whose glow rises on the left and sets on the right.
- **Never in the way**: they let every tap through, sit under dialogs, toasts and the tab bar, fade out
  toward the bottom of the screen, and keep text at 4.5:1 or better.
- **Lightning is gentle**: each flash is a faint light along the top of the screen, somewhere new each time, that
  flickers one to three times and dies away. The next comes seconds later, never on a beat, and there are never more than
  three flickers in a second.
- **When they rest**: they pause behind an open dialog and in a hidden tab. With reduced motion (the
  device's, the integration's Animations, or a card's `motion: reduced`) nothing falls or blows: only the
  still light of the sun, stars, clouds or fog stays. A wall panel hides them during bedtime.
- **See one now**: add `?weather=snowy` (or `?weather=lightning-rainy` for a thunderstorm) to a dashboard's address, or any other
  [Home Assistant condition](https://www.home-assistant.io/integrations/weather/#condition-mapping), even
  with the effects off. Reload the page to go back to the real weather.
- The section cards don't draw them: a page of your own layout holds other cards too.

## Bedtime

![Home Bedtime asking first, with what it will do](images/bedtime.webp)

Each room's bedtime (the integration's Bedtime switches) and Home Bedtime turn things off by label,
so a new lamp, TV or speaker joins bedtime once it's labeled and in its room:

| Label | At bedtime |
| :--- | :--- |
| **Household Light** (`household_light`) | Turned off |
| **Household TV** (`household_tv`) | Turned off |
| **Household Speaker** (`household_speaker`) | Its music stopped |
| **Stays on at bedtime** (`stays_on_at_bedtime`) | Left alone, and turning it on in a room in bedtime doesn't ask first (a night light, a TV with a sleep timer) |

A room's bedtime covers what's in its own area (and closes its curtains and blinds); Home Bedtime
covers the whole house. What a room's routine does beyond that (a fan turned on, a speaker in the
next room) goes in `bedtime_routines`, so its confirm dialog lists it too. The routines themselves
are your own automations, triggered by the Bedtime switches; the dialog lists the labeled things
from the same labels the automations use.

## Timers

![Two timers running on a wall panel](images/timers.webp)

A wall panel with `timer: true` has the house's timers in its header: the next one counting down, how
many more there are, and **Done** once one has finished. A tap opens them all.

- **Any number at once**: tap a length or type the minutes, with a name if you like ("Pasta"). Each
  can be paused, resumed, given another minute or cancelled on its own; a finished one stays for an
  hour, to start again or dismiss.
- **They're Home Assistant's**: the integration adds a timer list, **House timers**
  (`timer_list.house_timers`), so every panel shows the same ones and they run on while a panel sleeps.
  They're kept through a restart; one that ended while Home Assistant was down is announced if that was
  in the last ten minutes.
- **A finished one is announced** once, by name or length, on the house settings' `announce_speaker`,
  in quiet hours too (set it in the integration's options: a card's YAML doesn't reach the integration).
  With no speaker set, or with it offline, each panel chimes.
- **By voice**: "set a pasta timer for ten minutes", asked of Assist on a dashboard, starts one here. A
  voice satellite keeps a list of its own and rings itself; the panels show its timers too, by its name.

An automation can start one, or act on one that ends:

```yaml
actions:
  - action: timer_list.create_timer
    target:
      entity_id: timer_list.house_timers
    data:
      name: Dryer
      duration: "01:00:00"
```

## Thermostat presets

One tap puts every thermostat on Home, Away, Sleep or a preset of your own. Turn them on in the
integration's options (**Configure → Thermostat presets**): the house gets the three presets and a
**Thermostat preset** select, which the Climate section shows over the thermostats and your
automations pick from.

```yaml
actions:
  - action: select.select_option
    target:
      entity_id: select.thermostat_preset
    data:
      option: Away
```

- **Change, add or delete a preset** on the integration's page, under Thermostat presets: its name,
  its setpoint in Heat and in Cool, and its range in Auto. Changing the one that's on applies it.
- **Each thermostat gets the setpoint for the mode it's in**, and the new mode's when it's switched to
  Heat, Cool or Auto. One that's off, or in a mode without a setpoint, is left alone; one that was
  offline when the preset was picked gets it once it's back.
- **Set by hand**, the thermostats select the preset they all match, or **Override** (the option
  `override`) when they match none. While it's on, a mode change brings no preset back.
- **Which thermostats**: the ones picked in the options, else the house settings' `thermostats` there
  (not a card's YAML, which the integration doesn't see), else every one.
- A thermostat may refuse a narrow Auto range; Home Assistant's log says so, and the select shows
  Override.

**Coming from a helper of your own.** The dashboards still show an `input_select.thermostat_preset`
that an automation of yours applies, while the house has no select. Turning the presets on takes over
the preset it's on. Then turn that automation off, and point the automations that pick a preset at the
select: its options are the presets' names as you typed them (`Away`, not `away`).

## Camera widgets

![Lights, a lock and another camera on the picture, and a scene under it](images/cameras.webp)

A camera's picture can have widgets on it, each where the thing it's for is: the porch light on the
porch, the driveway's camera at the gate. Everyone who opens the camera sees and uses them.

A widget goes in one of two places, whichever the administrator picks:

- **On the picture**, as a small icon where the thing is: lit while it's on, and in words only for a lock or
  cover that isn't shut. **Hold one** (or point at it) to see its name; nothing is switched.
- **Under the picture**, as a button with its name, in a row that scrolls sideways: for a scene, say, which is
  nowhere in the picture. A new scene starts there.

What a tap does depends on what the widget is for:

- **A light or a switch** turns on or off, and is lit while it's on.
- **A lock** is amber and says so while it's unlocked, red when it's jammed. One tap locks it; unlocking takes two, the second within a few
  seconds, so a stray tap on the picture never lets anyone in. With a door contact in the lock's area it
  locks through the house's `script.safe_lock_door`, as the Security section does.
- **A cover** (a garage door, a gate, a shade) shows its state while it's open or moving. One tap closes it, or stops it while it
  moves, if it can stop; opening takes two taps, but for shades, blinds, curtains, shutters, awnings and
  dampers. Covers that only tilt aren't offered.
- **A scene** runs (a Stateful Scenes switch turns on and off).
- **A camera** changes the viewer to that camera (a doorbell's package camera, to that lens).

**The eye** in the live view's corner hides the widgets, for a clear picture, and shows them again. Each
device remembers its own choice, for every camera; editing always shows them. Full screen always starts with them
hidden, and the eye there shows them until you leave it.

**An administrator** places them, in the Cameras dialog: the pencil in the live view's corner, then
**Add** to pick what one is for, drag it into place (or move it with the arrow keys), tap it to name it, put it
under the picture or back on it, or remove it, and **Done**. Each change is saved as it's made, for the whole house. A camera has up to
24 widgets; a doorbell's package camera has its own. They're edited outside full screen.

Those on the picture stay on the same spot of the picture at any size, zoomed in or not, and keep their own size, as
sharp as ever, while the picture grows. Where the picture is too small for
them all (a phone), the ones that would overlap move apart just enough, and out from under the viewer's
buttons, and a state shows only where it fits. Zooming in puts each back on its own spot. Their saved places don't change. One whose entity is gone shows
only while editing, as Missing, to be removed. Each person sees only the widgets for cameras and entities
their Home Assistant account may read. The integration keeps them (`.storage/raineworks_dashboards.camera_widgets`),
so they need its version from the same release as the dashboards or later; without it there's no pencil.

## Robot vacuums

![A robot vacuum's dialog, with its rooms](images/vacuum.webp)

Every robot vacuum in Home Assistant shows on every card (a Matter vacuum such as a Matic, a
Roborock, any `vacuum.*`; never a Litter-Robot, whose litter box Home Assistant also calls a
vacuum: the Pets dialog has it).

- **The header** has a chip while a vacuum needs a look: amber with its problem ("Bin full",
  "Stuck") first, else blue while one cleans or heads home, else while one is paused. Nothing while
  they're docked; then they're in More (**Vacuum**), and on a phone's header as a chip that stays.
- **Its dialog**: what it's doing and its battery, its problem, Start (Resume when paused) or Pause,
  Stop, Dock and Locate (it beeps), its clean mode (a Matter vacuum's Clean mode select, else its
  suction levels) and its rooms: pick some and **Clean**. Each button is there when the vacuum has
  it, and stays busy until the vacuum reports what it was asked.
- **Rooms** are the areas its map is matched to in Home Assistant (the vacuum's settings, Map
  areas). The integration reads them for anyone (Home Assistant's own settings are for
  administrators); without the integration, only an administrator's dashboard lists them.
- **A problem** shows as a toast as it happens, and the integration pushes it to the household's
  phones (the [Cleaning](phone-alerts.md) kind), taking the push back once it's fixed. A refused
  command (`command_invalid_in_state`) isn't a problem, and one it already had when Home Assistant
  started, or when it came back online, isn't news.
- What a vacuum's entity doesn't say comes from the entities on its device, found by what their
  integration calls them: its clean mode (`select`, `clean_mode`), its error (`sensor`,
  `operational_error`), its state (`operational_state`, for Charging), its battery, and its Identify
  button (`button` with the identify class), which Locate presses when there is one: Home
  Assistant's Matter vacuums send `vacuum.locate` as an Identify of 0 seconds, which Matter takes as
  "stop identifying", so a Matic did nothing; the button asks for 15.

## Cars

![A car's dialog: its charge and driving over the last days, and its controls](images/cars.webp)

Every car in Home Assistant shows on every card, whichever integration it comes from; several at once are fine:

| Car | Integration |
| :--- | :--- |
| Kia, Hyundai, Genesis | [Kia Uvo / Hyundai Bluelink](https://github.com/Hyundai-Kia-Connect/kia_uvo) (`kia_uvo`), from HACS |
| Tesla | Home Assistant's own Tesla Fleet, Teslemetry or Tessie |
| Any other | Its own (Volvo, Renault, Subaru, FordPass, Rivian, …): see [Other cars](#other-cars) |

- **The header** has a chip while a car needs a look: amber when it's parked with a door, trunk or hood open, else green
  while one charges. Otherwise they're in More (**Cars**), and on a phone's header as a chip that stays.
- **Its dialog**: its battery or fuel and range, what it's doing, its warnings (tires, fluids, low fuel), its controls,
  and where it is on a map with when it was last heard from. With several cars, a chip each switches between them.
- **Its charts**, each for a car that reports what it's drawn from: its charge or fuel over the last 7 days, how far it
  was driven each day of the last 14, how much it charged each day (worked out from its charging power, so about right),
  and its temperatures over the last 24 hours. Its tires' pressures are beside them. They're read from Home Assistant's
  history, so a new car's fill in over its first days, and a sensor you've left out of the recorder has none.
- **On the map**: the [People](features.md#people) map has the cars on it too.
- **Its controls** are the ones it has. A Tesla has the most: locks, climate, charging and its limit, the charge port,
  trunk, frunk, windows, Sentry Mode, flash and honk. Kia Connect has locks, climate, windows on some cars, and flash and
  honk once you enable their buttons in Home Assistant. What can't be undone from the sofa (unlocking, opening, honking)
  takes a second tap. A button stays busy until the car reports what it was asked, or 10 seconds.
- **Climate** starts at the temperature you set. In a car with an engine that starts the engine, so it takes a second
  tap, and at home it needs the garage open: see [Starting an engine](#starting-an-engine).
- **Update** asks the car itself for its latest (Kia's Force refresh, Tesla's Wake). Each one uses a little of the car's
  12V battery, and the makers limit how many a day.
- A car's lock, doors and climate stay out of the house's: not in Security, the open doors, the thermostats or their
  presets.
- Outside every zone, its street is looked up on OpenStreetMap, as a person's is, while its dialog is open.

### Other cars

The dashboards know the integrations above by name. A car from any other is found by what it reports: its odometer, fuel,
range or tires, with a lock, a location or a second of those. A phone never counts, though Android's app reports the car
it's in.

Checked against what these integrations call things (their published code, not a real car of each):

| Brand | Integration |
| :--- | :--- |
| Audi, Volkswagen, Škoda, Porsche | `audiconnect`, `volkswagencarnet`, `myskoda`, `porscheconnect` |
| BMW, Mini | `cardata` (BMW's own data service: readings and location, no controls) |
| Chevrolet, GMC, Buick, Cadillac | OnStar2MQTT (locks and remote start as buttons) |
| Chrysler, Dodge, Jeep, Ram, Fiat | `uconnect` |
| Citroën, DS, Opel, Peugeot, Vauxhall | `stellantis_vehicles` |
| Ford, Lincoln | `fordpass` |
| Honda, Acura | `hondalink` |
| Jaguar, Land Rover | `jlrincontrol` (lock, location and range) |
| Lucid, Rivian, Smart, MG | `lucidmotors`, `rivian`, `smarthashtag`, `mg_saic` |
| Mercedes-Benz | `mbapi2020` |
| Nissan | `nissan_connect`; not Home Assistant's own older Nissan Leaf, which makes no device |
| Polestar | `polestar_api` (readings only) |
| Renault, Subaru, Volvo | Home Assistant's own |
| Toyota, Lexus | `toyota`, `toyota_na` |
| Tesla, by its older integration | `tesla_custom` |

Mazda's integration was withdrawn, so there's none to check. What a car can do is up to its integration: one that only
reads shows no controls.

- **What it shows** is read from its entities' names and device classes: its level and range, charging, locks, doors,
  windows, warnings, climate, trunk, and its place on the map. What the dashboards aren't sure of they leave out rather
  than guess.
- **Its other controls** are listed by name, each with a second tap, since only their names say what they do.
  **Show everything it reports** lists the rest of its sensors, but never its VIN, plate, address, coordinates or account.
- **Starting its climate** always takes a second tap, in case it has an engine.
- **Car controls** (below) limits it like any other.
- Something that isn't a car shows up as one? Hide its entities in Home Assistant, or turn the Cars module off. A car
  that doesn't show up reports none of the above, or splits itself over several devices.

### Starting an engine

An engine left running in a closed garage fills it, and the house, with carbon monoxide. So for a car with an engine
(one with a fuel level, or that the dashboards can't tell is electric):

- **The dashboards start it at home only with the garage open.** Every garage door (a cover of the garage class, not
  hidden) has to be online and all the way open: which one the car is behind isn't known. One that's closed, moving,
  partly open or offline turns the start off, and the dialog says which and why. So does changing the temperature while it
  runs (some cars stop and start again for that). **Stop** always works.
- Away from home the garage doesn't matter. A car whose place isn't known counts as home. A house with no garage door in
  Home Assistant has nothing to check.
- **Every remote start sends a push** to the whole household, with what the garage doors are doing. It's a
  [Security and safety](phone-alerts.md) one, which can't be turned off.
  - Asked for in Home Assistant (a dashboard, an automation, Assist, the integration's own action): pushed at once.
  - From the maker's app or the key: Home Assistant sees the engine or climate come on while the car is locked and at
    home. That's only as quick as the integration updates (every 10 to 30 minutes for Kia's, unless you change it), and a
    short start in between can be missed. Away from home it looks the same as someone driving, so it isn't pushed.
  - Driving out looks the same at first, even with the garage already closed behind it: many cars lock themselves, and
    what one says of its place can be minutes old. So 45 seconds later the car is asked whether it's still there, which
    uses a little of its 12V battery. It's pushed if a new position says so. If it doesn't say within four minutes, it's
    pushed only with the garage closed or offline; with it open, or no garage door in Home Assistant, a remote start can
    go unsaid.
- Only the dashboards hold a start back. Home Assistant itself, automations, the maker's app and the key still start the
  car with the garage closed: the push is what tells you.

### Closing the garage on a running car

As any garage door closes, whether from a dashboard, an automation, the opener or the wall button, the integration looks
at every car with an engine that's home (or whose place isn't known). It works with every dashboard closed.

- **The car may be running** (its engine or climate was on when it last reported, or it was started remotely in the last
  half hour): that's also what every drive out looks like, since many cars lock themselves and what one says of its place
  is minutes old. So nothing is sent yet. 45 seconds later the car itself is asked to report (that uses a little of its
  12V battery), and:

  | What the car says | A stop | A push |
  | :--- | :--- | :--- |
  | It has left, or it's off | No | No |
  | It's running, locked, and a position fixed since is still where it was | Yes | Yes, at the same moment |
  | Nothing within four minutes, or only part of that | No: someone may be driving it | Yes: it may be running, check it unless someone's driving it |

- The push is a [Security and safety](phone-alerts.md) one to the whole household, which can't be turned off. After a stop
  it's followed by whether the car went off, whether the stop failed (after two more tries), or, five minutes on, that
  nobody can tell. If the car turns out to have left, it's taken back.
- **The car is plainly off or away**: no stop and no push. Its integration is asked for its latest, and it's looked at
  again for ten minutes, since what a car last said can be old.
- **What the stop can't do.** It's made to end a remote start: Hyundai says its own works only on one. A car left running
  from its own start button likely keeps running, so open the garage and switch it off. And someone sitting in a locked,
  running car on the drive looks the same as nobody in it: what a stop does then is up to the car's maker.
- A car that says no position, or whose position isn't fixed anew within those four minutes, is never sent a stop, only
  the push. That's likelier where its integration has no button to ask it. Driving one of those out can send the push too.
- **How it's stopped**: its integration's stop button (Remote Stop, Stop engine…), else its climate turned off, else
  its remote start switch turned off. With none of them, there's only the push.
- **A door that goes offline counts as closed**, once it has been offline for three minutes: a restart or a short drop
  in the Wi-Fi isn't a closing. One that was already closed isn't closing again. So a car you're warming up with the
  garage open is sent a stop if the door goes offline.
- Which door the car is behind isn't known, so any garage door closing counts. A car's own garage door button or a
  hidden door doesn't.

This is no replacement for a carbon monoxide alarm: it only knows what the car reports, and a car nobody started
remotely that hasn't reported since can run unseen.

### Where a car can be controlled

Settings → Devices & services → Raineworks Dashboards → Configure → **House** → **Car controls** (`car_controls`):

| Option | `car_controls` | Its controls work |
| :--- | :--- | :--- |
| Anywhere (the default) | `anywhere` | Always |
| Only while the car is home | `home` | While the car is in the Home zone, wherever you are |
| Only while the car and the dashboard are in the same zone | `same_zone` | While you and the car are in the same Home Assistant zone: home, or any other you've made (work, say) |

- A wall panel is always at home; anyone else is where Home Assistant has their person. An account that's nobody's (a
  shared tablet's) counts as at home.
- A value that's none of these (a typo in YAML) counts as `home`, so a mistyped limit is still one.
- A camera's widget can't be for a car, which would get round this and the second tap.
- While they're off the dialog says why, and still shows everything. When Home Assistant doesn't know where the car (or
  you) is, they're off. **Update** always works, since where the car is may be old news.
- It's a guard against controlling the wrong car at the wrong time, not a lock: Home Assistant itself, Assist and
  automations still control the car for whoever may use its entities.
