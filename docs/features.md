# Features

What each part of the dashboards does and how to use it. A feature shows when your house has what it needs (the
**Needs** line; the full list is in [Modules](reference/modules.md)) and leaves no trace when it doesn't.

The pictures are the demo house (`bun run demo`, at `?full`): its rooms, people, songs and shows are made up.

| At home | Sound and screens | The household | Around the house |
| :--- | :--- | :--- | :--- |
| [Lighting](#lighting) | [Music](#music) | [Weather](#weather) | [Pets](#pets) |
| [Alarm, doors and garage](#alarm-doors-and-garage) | [Party mode](#party-mode) | [Calendar](#calendar) | [Laundry](#laundry) |
| [Cameras](#cameras) | [TVs](#tvs) | [To-do lists](#to-do-lists) | [Energy](#energy) |
| [Climate](#climate) | [Messages](#messages) | [Daily](#daily) | [Robot vacuums](cards.md#robot-vacuums) |
| [Bedtime](cards.md#bedtime) | [Assist](#assist) | [People](#people) | [Guest Wi-Fi](#guest-wi-fi) |
| [Timers](cards.md#timers) | [Cars](cards.md#cars) | [Notifications and alerts](#notifications-and-alerts) | [Holidays](#holidays) |

## Lighting

![A room: its lights' switch, scenes and a row per light](images/room.webp)

A tile per room, by floor, says what's on and takes its lights' color. Tap it for the room: all its lights at once, its
scenes, and a row per light with its brightness. The palette opens the colors, white temperatures and effects, for one
light or the whole room, each offered when a light has it.

- **All off** turns off every Household Light, and its toast has **Undo**.
- **Scenes** are [Stateful Scenes](https://github.com/hugobloem/stateful_scenes)' switches: the one that's on is filled
  with its lights' colors, and turning one on turns the room's others off.
- **In a room that's asleep** (its bedtime on), turning a light on asks first, so a stray tap wakes nobody.
- On a phone a room opens as a sheet from the bottom; drag it down to close.

**Needs:** lights labeled *Household Light*, in areas on floors ([labeling](installation.md)); Stateful Scenes for scenes.

## Alarm, doors and garage

![The PIN pad, warning that a window is open](images/alarm.webp)

The alarm's state is at the top of Security, with **Arm Home** and **Arm Away**, then a row per door and garage door
with its state in words and a button saying what a tap does.

- **Arming** opens the PIN pad, with the open doors and windows that would stop it. If Alarmo refuses, the card
  lists the sensors that did, with **Arm anyway** for a couple of minutes.
- **The arming check:** label the things your alarm relies on **Alarm System** (`alarm_system`) and the PIN pad
  counts them by kind ("Locks 2/3") and names any that isn't working.
- **Exit and entry delays** count down on the card, and beep on a wall panel.
- **What's open:** the amber chip in the header opens a list of every open door, window and garage door, with how
  long each has been open.

**Needs:** Alarmo for the alarm; `lock.*` entities, garage covers and door or window sensors for the rest.

## Cameras

![The camera viewer, with widgets on the picture](images/cameras.webp)

Security shows a snapshot of every camera, a new one every five seconds. Tap one for its live view, or **View all**.

- **Live** is WebRTC, and Home Assistant's own stream when that can't connect; the badge in the corner says which.
  Pinch, scroll or double-tap to zoom, and drag to look around. A doorbell's package camera is a picture in
  the corner: tap it to swap the two.
- **Smart detections** (a person, an animal, a vehicle, a package) show as badges, with an amber frame while it's happening.
- **Clips** are UniFi Protect's recorded events for the last 24 hours, 7 or 30 days, by kind: rings, objects or motion.
- **Talkback** says a quick or typed message on a camera's speaker, in the house's voice.
- **Widgets** put lights, locks, scenes and other cameras on the picture: see [Camera widgets](cards.md#camera-widgets).
- **The doorbell** opens its live view by itself when it rings.

**Needs:** `camera.*` entities; UniFi Protect for detections, talkback and clips.

## Climate

<img src="images/phone-climate.webp" alt="Climate on a phone" width="270">

A line per thing: each thermostat with its setpoint between − and + (tap its name for its mode), then scent diffusers,
curtains and blinds, and fans. A house-wide row of [thermostat presets](cards.md#thermostat-presets) sits over the
thermostats when they're on.

- **Curtains, blinds and fans are listed by floor**, as the lights are, each named with its room; a wall panel's own
  floor comes first.
- **Curtains, blinds and shades** open and close from the row; tap one to set how far. One that doesn't report its
  position while it moves shows an estimate.
- **Fans** have a switch; tap one for its speed, oscillation and presets.
- **Scent diffusers** show the fragrance and whether they're diffusing, and **Quick scent** gives the house a burst now.

**Needs:** `climate.*`, `cover.*` and `fan.*` entities; the [EverScent](https://github.com/raine-works/ha-everscent)
integration for diffusers.

## Music

![The music player: the speakers, and what's playing](images/music.webp)

Music Assistant on every speaker: a dialog on a desktop or wall panel, a tab on a phone, where a bar over the tabs also
keeps what's playing in reach (swipe it when several speakers play different things).

<img src="images/phone-music.webp" alt="Music on a phone" width="270">

| Tab | |
| :--- | :--- |
| **Now playing** | The cover, seeking, shuffle, repeat and volume (the whole group's when speakers are grouped), what's next, and moving the music to another speaker |
| **Queue** | The whole queue: tap a song to play from it, drag it by its grip, or use its menu to play it next or take it out |
| **Browse** | Your library as covers, latest played first, and a search of songs, artists, albums, playlists, radio and podcasts. Tap to play, or add it next or at the end |
| **Speakers** | Which speakers play along in sync, each one's volume and the group's |

![The queue](images/music-queue.webp)

![Browsing the library](images/music-browse.webp)

- **Live inputs:** a turntable, CD player or anything else plugged into a speaker gets a button of its own, and its icon
  turns while it plays ([setting one up](cards.md#the-house-settings)).
- **A soundbar playing its TV** shows what's on, and starting music there asks first, so nobody's show is cut off.
- **A recording** (the daily brief, the scripture) leaves the speaker by itself once it's finished; **Clear** takes a
  paused one off, with anything waiting after it.
- **Which speakers are listed:** the integration's **Music speakers** option, else the ones labeled *Household Speaker*,
  else all of them.

**Needs:** the Music Assistant integration;
[ha-music-assistant](https://github.com/raine-works/ha-music-assistant) for the whole queue, podcasts and the party link.

### Party mode

![The party's QR code, and the TVs to show it on](images/party.webp)

**Party**, in Now playing, shows a QR code. Guests scan it to search for songs and add them to the queue, with no login.
From the same dialog, copy or share the link, or put Music Assistant's Party Dashboard (the lyrics and the code) on your TVs.

On a wall panel, the **Party mode** button in the Music dialog fills the screen with every queue that's playing, the shown queue's
songs, search and speakers, and the QR code. It keeps the screen on while music plays.

**Needs:** Music Assistant's Party plugin with guest access on.

## TVs

![The TVs: what's on, its volume, inputs and apps](images/tvs.webp)

Every TV with what's on it: turn it on or off, pause, change the volume, open an app or switch inputs. Opening an app on a
TV that's off turns it on first. On the Home dashboard, **Remote** is a full pad with arrows, OK, Back and Home, and a
keyboard's arrows work too.

**Needs:** the [Google TV by Raineworks](https://github.com/raine-works/ha-googletv) integration. Label TVs
*Household TV* to list only those.

## Messages

![Announcing on the speakers and TVs](images/messages.webp)

- **Speakers:** pick the speakers and TVs, then tap a quick announcement, type one, or record your own voice
  and hear it back before it's sent. A chime plays first.
- **Phones:** a push to anyone in the household, up to 150 characters, signed by whoever sent it.
- **Notes:** a small note on the receipt printer.

Which speakers and TVs are offered, the voice and the chime are in the [integration's options](reference/options.md).
Automations use the same [actions](reference/actions.md).

**Needs:** a speaker that plays announcements, household phones with the Companion app, or an ESC/POS printer
(`escpos_printer`).

## Assist

The button with the sparkles listens, runs what you said through Home Assistant's preferred Assist pipeline, and speaks
the answer. The bottom of the screen glows while it works.

- **Follow up** with the microphone on the answer's card, in the same conversation. The answer stays for 30 seconds.
- **Type instead** with the keyboard button: typed questions get a written answer, not a spoken one.
- A tap anywhere outside the card closes it.

**Needs:** an Assist pipeline with speech to text, and text to speech for spoken answers. Browsers allow the microphone
only over HTTPS.

## Weather

![The weather, with charts and the ten-day forecast](images/weather.webp)

Now in the header; tap it for the next 24 hours, rain, wind, the details and the daily forecast. The weather outside
can also be drawn over the dashboards, thunderstorms included: see [Weather effects](cards.md#weather-effects).

**Needs:** a `weather.*` entity with forecasts.

## Calendar

![A month of events, and the picked day's](images/calendar.webp)

The next event is in the header. Tap it for a month of every calendar's events, with the picked day's beside it and
what's coming up. On phones and desktops an event's place opens in Google Maps.

**Needs:** `calendar.*` entities.

## To-do lists

![Chores, who they're for and when they're due](images/todo.webp)

A tab per list, and **Checked off** for what's done.

- **Swipe** an item right to check it off or left to delete it, each with **Undo**. Drag its grip to reorder.
- **Tap** its text to change what it says, when it's due and who it's for. The checkbox selects it, to mark done,
  assign, date, print or delete several at once.
- **Assign** an item to someone in the household, or leave it for anyone; they get a [push](phone-alerts.md) that opens
  it. Filter the list by person.
- **Print** a list on the receipt printer.

**Needs:** `todo.*` entities. Assignment and due dates need a list that keeps descriptions and dates, such as Local
To-do.

## Daily

![The daily brief](images/daily.webp)

- **Brief:** the weather, today's events and the news, to read or **Play** on a speaker or group.
- **Affirmation:** the household's for today, one for everyone, on every dashboard.
- **Study:** today's scripture and this week's *Come, Follow Me* lesson.

**Needs:** a package of your own that writes `sensor.daily_brief` with `script.daily_brief_generate` (an AI task and a
conversation agent that can search).

## People

![Where everyone is](images/people.webp)

Who's home is in the header. Tap for where everyone is, how far away, their phone's battery, and a map, with your [cars](cards.md#cars) on it.

**Needs:** `person.*` entities with a device tracker, such as the Companion app's.

## Notifications and alerts

The bell shows Home Assistant's notifications while there are any: swipe one away, or clear them all.

Toasts say what's happening as it happens: red for the alarm, amber for a door that opened, blue for the doorbell,
green for the alarm armed or disarmed. Which pushes reach your phone is up to you: see [Phone alerts](phone-alerts.md).

## Pets

![Litter box visits, weight and food](images/pets.webp)

Each pet's litter box visits, weight and food as charts, and the robots' levels, with **Cycle**, **Reset** and **Give snack**.

**Needs:** the Litter-Robot integration (Litter-Robot and Feeder-Robot), and a `person.*` per pet.

## Laundry

![The washer with 24 minutes left](images/laundry.webp)

The washer and dryer show in the header only while one runs, is paused or has finished, with the time left, and a toast
says when one is done.

**Needs:** each machine's sensors in the integration's **Laundry** options, or `laundry` in the
[house settings](cards.md#the-house-settings).

## Energy

![What the house uses now, and where it went](images/energy.webp)

What the house uses now, split by circuit, with the load that's always on, then today by hour or the week or month by day,
and each circuit's share.

**Needs:** Home Assistant's Energy settings with a grid meter, and individual devices for the split.

## Guest Wi-Fi

![The guest network's QR code](images/guest-wifi.webp)

On the wall panels: guests point a phone at the code to join, or type the name and password under it.

**Needs:** the integration's **Guest Wi-Fi QR code** option, an image of the code such as the UniFi integration's (it
comes disabled; enable it first).

## Holidays

![Halloween's pumpkin beside the date](images/holiday.webp)

A small character sits beside the date in the days before a holiday, and on it: tap it for a countdown, then a few
jokes. On a holiday's own day in the calendar it's there too, and a cupcake marks a birthday. On the wall panels the
holiday also has sounds, for the doors, the doorbell and the alarm; the button beside the character mutes them for an hour.

![Christmas's gingerbread man, just tapped](images/holiday-tap.webp)

In a holiday's days, more of the house joins in:

- **Confetti**: each tap on the character makes it hop and throws a little confetti in the holiday's colors.
- **Quick messages**: [Messages](#messages) opens on a category for the holiday, for the speakers, the phones and the
  printed notes ("Cookies are ready").
- **At the cameras**: talking through a camera leads with the holiday's lines, for visitors at the doorbell ("Happy
  holidays! Thanks for stopping by.") and for the family indoors.
- **The announcement chime** becomes the holiday's sound, even over a chime of your own. An automation can keep the usual
  one with `holiday_chime: false` ([`announce`](reference/actions.md)).

![Messages in December, open on Christmas](images/holiday-messages.webp)

New Year's, Valentine's Day, St. Patrick's Day, Easter, Mother's Day, Father's Day, the 4th of July, Halloween,
Thanksgiving and Christmas. See one now by adding `?holiday=halloween` to a dashboard's address.

**Needs:** nothing (birthdays: a calendar named *Birthdays*). Turn it off with `modules: { holidays: false }` in the
[house settings](cards.md#the-house-settings).
