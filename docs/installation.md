# Installation

You need Home Assistant 2026.12 or later, whose Home Assistant Marketplace installs it.
An Android wall panel or phone needs Android System WebView 139 or later to draw everything as
designed ([wall panels](wall-panels.md#the-browser-android-system-webview)).

## 1. The integration

[![Open your Home Assistant instance and open this repository in the Home Assistant Marketplace.](https://my.home-assistant.io/badges/marketplace_repository.svg)](https://my.home-assistant.io/redirect/marketplace_repository/?owner=raine-works&repository=ha-dashboards&category=integration)

1. Open this repository in the Home Assistant Marketplace with the button above, or open the
   Marketplace (Settings → Marketplace) and add `https://github.com/raine-works/ha-dashboards` as a
   custom repository of type **Integration**. Download **Raineworks Dashboards**.
2. Restart Home Assistant.
3. Settings → Devices & services → **Add integration** → **Raineworks Dashboards**.

The integration serves the dashboards on every page of Home Assistant: there's no Lovelace resource
to add, and a new release reaches every open dashboard by itself (pages show "Dashboard updated" with
a Reload button, or reload when you come back to them, once for each release).

## 2. A dashboard

Settings → Dashboards → **Add dashboard** → New dashboard from scratch. Open it, choose Edit, then
the three dots → **Raw configuration editor**, and replace everything with:

```yaml
views:
  - title: Home
    path: home
    panel: true
    cards:
      - type: custom:home-dashboard
```

That's the whole dashboard: the card fills the view, with its own header (the sidebar opens from its
button). On a phone it becomes a tab per section. For a wall tablet, see [Wall panels](wall-panels.md).

## 3. Your lights

The lighting section lists lights labeled **Household Light** (`household_light`), by floor and
room, so it shows the lamps and ceiling lights people switch, not every LED in the house:

1. Settings → Areas, labels & zones → Labels → **Create label** "Household Light".
2. Give it to your room lights (and light switches), and make sure each is in an area on a floor.

Scenes show on their rooms when you use [Stateful Scenes](https://github.com/hugobloem/stateful_scenes).

Speakers and TVs work the same way, but only if you want them to. The dashboards list every speaker
and every TV of Google TV by Raineworks until you give one of them the label:

- **Household Speaker** (`household_speaker`), on the speakers' `media_player`s (Music Assistant's,
  where it's in use): from then on
  only labeled speakers show in the music player, the Messages dialog and the Daily dialog's Play on.
- **Household TV** (`household_tv`), on Google TV by Raineworks' `media_player`s: from then on only labeled
  TVs show in the TVs dialog, the Messages dialog and Party mode's Show on TVs. Party mode lists
  Music Assistant's display for each labeled TV that's available, matched to it by name.

The music player can have its own: **Settings → Devices & services → Raineworks Dashboards → Configure →
House → Music speakers** picks exactly which of Music Assistant's speakers it lists, and in what order,
whatever their label. Left empty, it lists them as above. Bedtime routines still go by the label.

The Messages dialog can have its own too: **Settings → Devices & services → Raineworks Dashboards →
Configure → House → Messages speakers and Messages TVs** pick exactly which it offers (only speakers
that play announcements can be picked). Left empty, it offers every speaker that plays announcements
and every TV of Google TV by Raineworks (the labels above still apply).

Put speakers and TVs in their rooms' areas too: a message sent from the Messages dialog to a TV and a
speaker in the same area shows on the TV (a card sized to the message) and is spoken only by the
speaker. A TV speaks a message at its own volume, never the dialog's. A speaker in a group (Music
Assistant's, Sonos's) shows in the dialog as its group, one row naming every speaker in it: picking it
picks the whole group, which hears the message together.

Announcements play on speakers that support them (Music Assistant, Sonos, Google Cast, ESPHome,
Google TV by Raineworks); one that doesn't is left out, and the announce action names it in its answer
(`unsupported`). The chime and the message are joined into one file, and each speaker gets it its
own way:

- **Only the speakers picked** hear it: a message to one speaker of a group plays on that speaker,
  never the rest of its group.
- **A whole group picked** (its row in the dialog, or every one of its speakers in the action), idle
  with nothing in its queue, plays it as the group itself, truly in sync on its shared clock, with no
  regrouping first; each one's volume is put back after, and the group stays a group.
- **Every other speaker** (part of a group, or a group that's playing) gets Home Assistant's own
  announcement: its music lowers for the message and comes back.

Every speaker, group and TV gets ready first (volumes set), then they all start at the same moment.
Separate speakers have no shared clock, so they can still be a fraction of a second apart; rooms within
earshot of each other sound best grouped. Music Assistant before 2.11 plays an announcement to several
speakers of one playing group one after another, rather than together.

The chime is the integration's own two-note chime until you upload one: **Settings → Devices &
services → Raineworks Dashboards → Configure → Chimes** takes any audio file (the first 10 seconds,
converted to an MP3) and makes it the house's chime. Pick another there, go back to the integration's,
or remove the ones you don't want. In a holiday's days, the holiday's sound plays instead; a message
can ask for a chime of its own (the announce action's `chime_sound`).

## 4. What it found

Open the dashboard: every section that has something to show is there. Anything missing needs
something Home Assistant doesn't have yet; [Modules](reference/modules.md) says what each feature
needs. Settings discovery can't work out (the speaker that announces, the voice, the laundry's
sensors) are in the integration's options: see [Integration options](reference/options.md).

## Or let an assistant do it

Once the integration is added, an AI assistant can do steps 2 to 4 with you: list what your house has
and what's missing, label your lights, create the dashboards. It connects through Home Assistant's own
MCP server; see [Setting up with an assistant](assistant.md).

## Optional companions

- [Warden](https://github.com/raine-works/ha-warden): pick a Warden group as the household (who the
  dashboards list, message and assign chores to), and limit what a shared tablet's user can open.
- [ha-music-assistant](https://github.com/raine-works/ha-music-assistant): the music player's whole
  queue, podcast episodes and the Party link (the built-in Music Assistant integration gives only the
  playing and next song).
