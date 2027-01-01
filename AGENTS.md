# AGENTS.md

A guide for developers and AI coding assistants working on Raineworks Dashboards: how the code is
laid out, how it's built, and the rules it keeps.

## Raineworks base rules

This repository follows Raineworks' base rules, in [`.raineworks/base.md`](.raineworks/base.md): read them before
changing anything. They're a copy of `base.md` in `raine-works/agents`, kept current by its sync: change them there,
not here. Where this file is more specific, it wins.

@.raineworks/base.md

## Layout

```text
ha-dashboards/
├── custom_components/raineworks_dashboards/   # the Home Assistant integration (Python, the Home Assistant Marketplace)
├── tests/                                     # the integration's tests (pytest)
├── packages/                                  # Bun workspaces
│   ├── ui/            # @app/ui: every section, dialog and primitive the cards share
│   │   └── src/
│   │       ├── components/ui/    # shadcn/ui (new-york v4) ported to Preact, plus panel extensions
│   │       ├── components/<area>/# sections and dialogs: lighting, security, climate, music, camera…
│   │       ├── context/          # HassContext (the hass store and selector hooks), house config, modules
│   │       ├── lib/              # pure logic: discovery and data shaping, unit tested
│   │       ├── hooks/            # shared hooks: useOptimistic, useBusy, useNow…
│   │       ├── panel/            # definePanelElement(): the custom element, ShadowRoot and providers
│   │       ├── styles/theme.css  # the design tokens
│   │       ├── themes/           # the themes as data: presets, their CSS and Home Assistant themes, the editor's builder
│   │       └── types/            # Home Assistant's types
│   ├── dashboards/    # @app/dashboards: the cards (src/home, src/wall-panel, src/sections), one bundle
│   ├── dashboard-build/ # the Bun build: React Compiler, CSS into the ShadowRoot, chunks
│   ├── ha-client/     # the tools' websocket client (HA_URL / HA_TOKEN) and house snapshot
│   ├── mcp/           # the setup MCP server run locally (stdio, no SDK): `bun run mcp`; the integration has its tools and more
│   ├── kit/           # @raineworks/ha-dashboards on npm: house.yaml's parser, bedtime routines, the MCP (bundled)
│   └── demo/          # a made-up house and mock hass: `bun run demo`
└── scripts/           # house-audit, capability report, reference docs, themes.json, brand icons, screenshots, holiday and modules fixtures, Tailwind lint
```

## Build, test, deploy

```bash
bun run demo            # the cards on the demo house, no Home Assistant (needs a build: build:local or dev)
bun run dev             # build on every change; never deploys
bun run build:local     # build packages/dashboards/dist/dashboards.js
bun run build           # build and upload to Home Assistant (POST /api/raineworks_dashboards/bundle)
bun run build:integration  # pack the build into the integration's www/ (what a release ships)
bun test && bun run typecheck && bun run lint
bun run audit:house -- --strict   # no house's entity ids or personal names in the source
bun run report          # which modules a real Home Assistant would show
```

- **One bundle** serves every card (`dashboards-<hash>.js`, named by its content, with `.br` / `.gz`
  copies and `version.json`). The integration serves it from `/config/raineworks_dashboards/www` on
  every page (`frontend.add_extra_js_url`). A release's packaged build is copied in when it's newer;
  `bun run build` uploads one there at once. Open pages notice a new build themselves
  (`BundleUpdates`, comparing their own file with `version.json`).
- **Chunks:** code imported with `import()` becomes a chunk of its own, loaded on demand. Keep heavy
  libraries (Leaflet, Recharts) behind `import()` + `lazy`; `bundle.test.ts` budgets the bundle.
- **React Compiler** runs over every package (`REACT_COMPILER_REPORT=1` lists what it skipped). Keep
  code compilable: no ref reads or writes during render, no hooks after an early return, no
  `try`/`catch` around optional chaining in a component.
- **Dependencies** come from the root `catalog`, pinned to exact versions (`dependencies.test.ts`).
- **Releases:** merging the release pull request (`release-pr.yml`, Raineworks' shared one: `Release v<version>`,
  kept open on master with the next version from what's merged) sets the version in
  `custom_components/raineworks_dashboards/manifest.json` and `packages/kit/package.json` (`kit.test.ts` keeps them
  equal); after the tests pass, the release workflow publishes the npm package `@raineworks/ha-dashboards`
  (`packages/kit`) and then a release whose zip carries the built bundle. Never bump the version by hand.

## Themes

A theme is data (`packages/ui/src/themes`): shadcn's tokens for light and dark, the status,
chart and sidebar colors, and optional effects (a two-color gradient, edges, glow). Presets in
`themes/presets/` (Raineworks, the default; Neutral; Blue, Green, Orange, Rose, Violet).

- **The dashboards**: the card writes the active theme's tokens into its ShadowRoot
  (`themes/css.ts`) and its effects as `data-effects` on the mount point, which the effect styles
  at the end of `styles/theme.css` key off (gradient edges on primary buttons, selected toggles and
  active tabs, never a card or a tile; the glow; the header's hairline). The active theme
  (`themes/catalog.ts`): a card's `theme` option, else the theme Home Assistant applies when it's
  one of ours, else the house theme.
- **Home Assistant**: each theme becomes a full Home Assistant theme (`themes/ha-theme.ts`: hex
  where the Companion apps or `--rgb-*` need it, the primary palette, cards, inputs), written to
  the integration's `themes.json` by `bun scripts/themes.ts` (a test fails when it's stale). The
  integration (`themes.py`) registers them at runtime, again after `frontend.reload_themes`, makes
  the house theme (its Theme option) the default (again after a reload, which puts a default no YAML
  defines back to Home Assistant's own; a default set to another theme is left alone), and keeps custom themes (each person's own, or an
  administrator's for the house).
- **Picking**: the Appearance dialog (`components/appearance/`) saves a person's theme to their
  Home Assistant profile (a `settheme` event, as Home Assistant's Profile page does).
- **Making**: the theme editor (`ThemeEditor.tsx`, loaded on demand) builds a theme from choices
  (`themes/build.ts`: a starting theme, an accent color or gradient, a gray base, a radius,
  effects; shadcn CSS in and out), previews it on the real components, and saves it with its Home
  Assistant theme generated in the browser (`raineworks_dashboards/themes/save`). Each effect reads
  its own colors (`--edge-from/to`, `--glow-from/to`, falling back to the gradient), since the page's
  `data-effects` reaches into a preview: the preview makes the ones its theme lacks transparent.
- Statuses keep their own colors in every theme; the gradient is decoration, never a status.
  Effects can't use `@property` (it doesn't work in a ShadowRoot): edges fade with opacity.

## No house in the source

The dashboards name no entity of any particular house. They discover (`lib/`), then read what
discovery can't tell from the house settings: the integration's options, under a card's `house`
YAML option, which wins key by key (`lib/house-config.ts`, `useHouseConfig()`). A new
house-specific value is a house setting, never a literal. `bun run audit:house` finds entity ids and
personal names (from a gitignored `.house-terms` list); a discovery convention carries
`// house-audit: discovery`. Examples and tests use made-up names.

**Modules** (`lib/modules.ts`): every feature has an id, what it needs, and a `detect()` over the
states and registries the frontend has. A module is on while detected and not turned off
(`house.modules`). Gate its UI with `<ModuleGate id="…">` or `useModule(id)`; a new feature is a new
module, with its detection tested.

## Rules

### Components (shadcn/ui, Preact)
- `components/ui/*` mirrors shadcn **new-york v4** (classes, variants, `data-slot`), ported to
  `preact/compat` without Radix: stateful primitives are small hand-written equivalents keeping
  shadcn's markup and `data-state`. Add primitives by porting shadcn's source.
- A consumer's `className` is for layout only. A new look is a new variant.
- Theme tokens only (`bg-background`, `text-muted-foreground`, status tokens `success`, `warning`,
  `info`, `alarm`), never raw palette colors for surfaces and text.
- Dialog sizes: `workspace` for feature dialogs, `default` for confirmations and pickers, `sheet`
  for a picker that rises from the bottom edge on phones (`default` elsewhere), `compact` for a
  narrow column (the alarm keypad), `fullscreen` for the whole screen under the toolbar (Party
  mode), and `detail` (the design's dialog for a room, a device, a confirmation or a picker: 480px,
  a sheet on phones), which replaces `default` and `sheet` as the overhaul lands. A dialog never sets
  its own width or height. On phones `sheet` and `detail` drag down to close (Vaul's gesture,
  hand-written: `lib/sheet-drag.ts`), and slide away the same way when closed otherwise (a tap
  outside, the X, Back); mark what takes a vertical drag itself `data-sheet-no-drag`.
- A number people adjust or watch change in place (a setpoint, a temperature, a level, a countdown)
  is a `NumberFlow`; never a count (All off (n), a badge: they change with the house, and each roll
  restyles every frame), one that changes every second at a panel's edge, or one a slider moves
  ([components.md](docs/design/components.md#numberflow)).
- Motion goes through the `motion-reduce:` variant (or `lessMotion()` in code), never
  `prefers-reduced-motion` alone: it also follows a card set to `motion: reduced`
  ([docs/performance.md](docs/performance.md)).
- The design's building blocks (docs/design/components.md): `Section` and `SectionGroup`
  (`@app/ui/layout`), `Tile` / `TileGrid`, `StatusTile`, `DeviceRow` and `IconTile`
  (`@app/ui/components`), on the radius, type and density tokens (`rounded-tile`, `text-title`,
  `p-pad`…) and Button's `md` / `action` sizes. New UI is built from them; the older patterns go
  as each phase of docs/design/overhaul-plan.md lands.
- Buttons never squish: share a row with `flex-1`, never equal grid columns.
- Wall panels are a size up for fingers (`touch:` variant, nothing under 44px). Check layouts at
  1280×800 and 960×600, and phones at 540px wide.
- **Section cards** (`src/sections`, `definePanelElement`'s `card`) sit in Home Assistant's own layout:
  inside one, the breakpoint variants follow the card's width (the `[data-card]` container, theme.css),
  so a section must lay out from its classes, never the window's size; dialogs portal outside it and
  follow the screen. What the page needs once (toasts, the Assist glow, the banner) mounts on the page
  host only (`panel/page-host.ts`), never in a section. Check a section card at a column's width
  (~360px) on a desktop window ([docs/cards.md](docs/cards.md#section-cards-your-own-layout)).
- Words: dialog titles in Title Case, everything else sentence case, "…" never "...".

### Shadow DOM
- Each card renders in a ShadowRoot with its CSS injected. Tailwind's `@property` fallbacks are
  unwrapped at build time; fonts are registered on the document (`panel/fonts.ts`).
- Dialogs portal into the mount point (`DialogPortalContainer`), never `document.body`.
- Nothing renders over Home Assistant's toolbar but an open dialog's overlay; heights use
  `--panel-height`, never `vh`.

### Discovery and data (`lib/`)
- Discovery and data shaping are pure functions in `packages/ui/src/lib/`, tested in
  `lib/__tests__/` against made-up houses (`house-fixture.ts`).

### Real time and resilience
- **Subscribe to what you show.** The card's `hass` goes into a store; components select from it
  (`useEntity`, `useHassSelector` with a narrow `watch`), never the whole `hass`.
- **Every tap shows something at once:** optimistic state (`useOptimistic`) or a busy button
  (`useBusy` + `waitFor`) until Home Assistant reports the effect.
- **A crash stays local:** every section and dialog sits in an `ErrorBoundary`.
- **Failed service calls say so** (`useHassApi().callService` toasts them).
- Never open Home Assistant's own more-info dialogs; build a panel dialog instead.

## The integration

`custom_components/raineworks_dashboards` (Python 3.14, Home Assistant 2026.12+):

- `config_flow.py`: setup, the options menu, and the wall panel and thermostat preset subentries
- `serve.py` / `bundle.py`: the served bundle and the admin-only upload
- `websocket_api.py`, `household.py`: `raineworks_dashboards/info` (the household and house settings)
- `panels.py`, `hardware.py`, `status_light.py`: wall panels as config subentries and their hardware
- `switch.py`, `datetime.py`, `binary_sensor.py`, `sensor.py`: bedtime, the holiday mute, lock
  faults, the household's affirmation
- `themes.py`: the themes in Home Assistant, and the custom ones ([Themes](#themes))
- `select.py`, `thermostat_presets.py`: the thermostat presets (each a config subentry) and the select that sets them
- `timer_list.py`: the house's timers, a Home Assistant timer list kept through restarts and announced as each ends
- `notify.py`, `announce.py`, `speech.py`, `todo.py`, `printer.py`, `clips.py`, `sounds.py`, `chimes.py`: actions, the
  clip upload, and the announcements' chimes (the integration's, and the house's own uploaded in the options)
- `holidays.py`: the dashboards' holiday calendar ported to Python, for the holiday chime, held to the TypeScript by
  `tests/fixtures/holidays.json`: after changing `lib/holidays.ts`, run `bun scripts/holiday-fixture.ts`
- `files.py`: recordings, clips and chimes written whole or not at all
- `llm_api.py`, `modules.py`: the setup tools, an LLM API Home Assistant's MCP server serves
  (administrators only; changes go through Home Assistant's own websocket commands as the caller), and
  the dashboards' module detection and house settings parser ported to Python, held to the TypeScript by
  `tests/fixtures/modules.json`: after changing `lib/modules.ts` or `lib/house-config.ts`, run
  `bun scripts/modules-fixture.ts` ([docs/assistant.md](docs/assistant.md))
- `push.py`: each household member's phone alerts (push categories `notify_people` skips for them;
  Security and safety always comes through), see [docs/phone-alerts.md](docs/phone-alerts.md)
- `camera_widgets.py`: the widgets on the cameras' pictures (`raineworks_dashboards/camera_widgets/subscribe` for
  anyone, only what they may read; `…/save` for administrators), see [docs/cards.md](docs/cards.md#camera-widgets)
- Cars: a car's lock, climate and doors are never the house's, so anything that goes over the house's locks, climates or
  openings leaves them out: `isCarEntity` (`lib/car-platforms.ts`), and `car_entities` in `modules.py`, its port. Cars of
  the integrations in `CAR_PLATFORMS` are known by name, any other's by what they report
  ([docs/cards.md](docs/cards.md#cars))
- `car_starts.py`: a Security and safety push whenever a car with an engine is started remotely, asked for in Home
  Assistant or seen on the car; the dashboards' own check that the garage is open is `lib/car-start.ts`
  ([docs/cards.md](docs/cards.md#starting-an-engine))
- `engine_cars.py`, `car_ask.py`: the cars with an engine and what they say, and the question `car_starts.py` and
  `car_garage.py` ask one that's running, locked and at home: still there, or being driven out?
- `car_garage.py`: as a garage door closes, asks a car that may be running to report, stops it only if a new position
  says it's still in there (driving out looks the same until then), and sends a Security and safety push
  ([docs/cards.md](docs/cards.md#closing-the-garage-on-a-running-car))
- `vacuums.py`: robot vacuums: `raineworks_dashboards/vacuum_areas` (the areas each vacuum's map is
  matched to, for any user; Home Assistant's own entity settings are admin-only) and a push (category
  `cleaning`) when one gets a problem, taken back once it's gone ([docs/cards.md](docs/cards.md#robot-vacuums))

Tests: `.venv/bin/python -m pytest -q`; lint: `.venv/bin/ruff check custom_components tests` and
`ruff format`. Each test has its own `/config` (`tests/conftest.py`).
