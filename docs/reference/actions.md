<!-- Written by scripts/docs.ts from custom_components/raineworks_dashboards/services.yaml and strings.json: edit that, then run `bun scripts/docs.ts`. -->

# Actions

The integration's actions, for automations, scripts and Assist.

## `raineworks_dashboards.add_todo_item`

Adds an item to a to-do list, for a household member (an 'Assigned to' line in its description) or anyone, and tells whom it's for.

| Field | Required | Default | What it is |
| :--- | :--- | :--- | :--- |
| `list` | yes |  | The to-do list. |
| `item` | yes |  | What to do. |
| `person` |  |  | Who it's for; empty for anyone. |
| `note` |  |  | A line under the assignee (left off on a list that keeps no notes). |
| `due_date` |  |  | When it's due (left off on a list that keeps no due dates). |

## `raineworks_dashboards.announce`

Speaks a message in the house's voice, or plays a voice clip, on the speakers (every one asked for, grouped or not) and on the TVs that are on, after a chime (in a holiday's days, the holiday's sound). Only speakers that play announcements hear it: their music lowers and comes back; any other is left out and named in the answer. Only the speakers asked for hear it, never the rest of their group, and every speaker, group and TV starts at the same moment. Skipped during quiet hours and bedtime unless told otherwise.

| Field | Required | Default | What it is |
| :--- | :--- | :--- | :--- |
| `message` |  |  | What to say (this or a URL). |
| `url` |  |  | A clip to play instead of a message (a recorded voice message), after the chime when Chime is on. |
| `speakers` |  |  | Speakers by entity id or name; the House options' announcement speakers when empty (none when TVs are named). |
| `volume` |  | `75` | The announcement's volume. |
| `chime` |  | `true` | Play a chime before it. |
| `holiday_chime` |  | `true` | In a holiday's days, its sound as the chime. |
| `chime_sound` |  |  | One of the integration's sounds (birthday) or an uploaded chime (its name in lowercase, dashes for spaces: doorbell-ding), instead of the house's chime. |
| `quiet_hours` |  | `true` | Skip it during the House options' quiet hours and while bedtime is on (off for announcements a person starts). |
| `tvs` |  | `true` | Also play it on the TVs: true for every TV that's on, false for none, or a list of TVs (those that are on). A TV keeps its own volume. |
| `sync` |  | `true` | When every speaker of a group is asked for and the group is idle with nothing queued, play it as the group itself (in sync, on its shared clock); each speaker's volume and the leader's repeat are put back after, and the group stays a group. Off: an announcement on every speaker. |
| `wait` |  | `true` | Wait for it to be spoken; off answers at once and speaks in the background. |
| `cache` |  | `false` | Keep the spoken audio to reuse for the same message. |

## `raineworks_dashboards.notify_people`

Sends a push to household members' phones (their Companion apps). No people: the whole household. Answers which phones it went to (`sent`), who turned the kind off (`skipped`) and who has no phone with the app (`no_phone`).

| Field | Required | Default | What it is |
| :--- | :--- | :--- | :--- |
| `people` |  |  | Who to notify. Leave empty for the whole household. |
| `exclude` |  |  | People to leave out (whoever made the change). |
| `title` | yes |  | A few words, such as who it's from. |
| `message` | yes |  | What to say. |
| `data` |  |  | The Companion app's data (tag, group, channel, clickAction, url, actions, image…). |
| `category` |  |  | What kind of push it is, so people who turned that kind off in the Home dashboard don't get it. Security and safety always comes through; no category goes to everyone. |

## `raineworks_dashboards.notify_todo_assignee`

Pushes a to-do item to whom it's for (anyone: the household but whoever added it), with Mark done. It's a To-do push: people who turned To-do off in their phone alerts don't get it.

| Field | Required | Default | What it is |
| :--- | :--- | :--- | :--- |
| `person` |  |  | Who it's for; empty for anyone. |
| `list` | yes |  | The to-do list. |
| `item` | yes |  | The item's summary (finds it without a uid). |
| `uid` |  |  | The item's uid, when known. |
| `uids` |  |  | Several items at once; the item then lists their summaries. |

## `raineworks_dashboards.print_note`

Prints a note on the receipt printer: titled Note, who it's from and when, the message big and centered.

| Field | Required | Default | What it is |
| :--- | :--- | :--- | :--- |
| `message` | yes |  | The note (plain text: the printer has no emoji). |
| `sender` |  |  | Who it's from (40 characters at most); empty for no name. |
| `printer` |  |  | Empty for the first receipt printer. |

## `raineworks_dashboards.print_todo_list`

Prints a to-do list's open items (or those picked) as a checklist, each with its due date and who it's for.

| Field | Required | Default | What it is |
| :--- | :--- | :--- | :--- |
| `list` | yes |  | The to-do list. |
| `uids` |  |  | The items to print (their uids); empty for every open item. |
| `person` |  |  | Whose slip this is (their name): titled with it, their own items not repeating it. |
| `printer` |  |  | Empty for the first receipt printer. |

## `raineworks_dashboards.record_speech`

Speaks a long text in the house's voice into one MP3 (in segments of whole sentences, joined with a short pause between, tagged with a title and artist) in /config/raineworks_dashboards/speech, served by the integration, and answers its URL and duration. The same text asked for again the same day answers the file it made.

| Field | Required | Default | What it is |
| :--- | :--- | :--- | :--- |
| `message` | yes |  | What to say; any length. |
| `name` | yes |  | The recording's name (lowercase letters, digits and dashes), which starts its file name, followed by the date and a hash. |
| `title` |  |  | Its title tag, which the music player shows. |
| `artist` |  |  | Its artist tag (a date, say), which the music player shows under the title. |
| `keep_latest` |  | `true` | Remove this name's older recordings. |
| `force` |  | `false` | Record it even when today's recording of the same text is there. |

## `raineworks_dashboards.reload_panels`

Presses every wall panel's reload, so each loads its dashboard again (a new version, after a deploy).

## `raineworks_dashboards.set_affirmation`

Stores a household member's daily affirmation (the Daily dialog shows it).

| Field | Required | Default | What it is |
| :--- | :--- | :--- | :--- |
| `person` | yes |  | A household member. |
| `text` | yes |  | The affirmation. |

## `raineworks_dashboards.wake_panels`

Turns on every wall panel's screen.
