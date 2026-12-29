# Architecture

How Kacey is put together, and why it is put together that way.

This document is about **structure**: what the pieces are, which of them may know
about which others, and the invariants that hold the whole thing up. It is not an
API reference — every module carries a header comment explaining its own job, and
that is the place for detail about how one piece works. Read this first, then read
the file you actually need.

Since **KC 2.0.0 (Kacey 2)** Kacey is a small server **skeleton** (`core/`) and
**plugins** (`plugins/<id>/`). The contract between them is
[docs/redesign/SKELETON-API.md](docs/redesign/SKELETON-API.md) and the decisions
behind it [docs/redesign/DECISIONS.md](docs/redesign/DECISIONS.md); this file says
how the pieces fit. The frontend and feature sections below were written for Kacey 1
and are kept for their reasoning, which still holds; where a module moved into a
plugin, its plugin is named.

## Contents

- [The whole system](#the-whole-system)
- [The skeleton and the plugins](#the-skeleton-and-the-plugins)
  - [The skeleton](#the-skeleton)
  - [A plugin](#a-plugin)
  - [Data](#data)
  - [Between plugins](#between-plugins)
  - [Kacey's tools and persona](#kaceys-tools-and-persona)
  - [Settings](#settings)
  - [The shell and the plugins' clients](#the-shell-and-the-plugins-clients)
  - [The plugins](#the-plugins)
- [Frontend](#frontend)
  - [The rules](#the-rules)
  - [The directories](#the-four-directories)
  - [What is not a module](#what-is-not-a-module)
- [A turn, end to end](#a-turn-end-to-end)
- [The orb: one derived state](#the-orb-one-derived-state)
- [The microphone: three listeners, one device](#the-microphone-three-listeners-one-device)
- [Who owns which state](#who-owns-which-state)
- [The two import cycles](#the-two-import-cycles)
- [Backend](#backend)
  - [The sign-in](#the-sign-in)
  - [The calendar day model](#the-calendar-day-model)
  - [The routine on concrete dates](#the-routine-on-concrete-dates)
  - [The night routine (D.R.E.A.M.)](#the-night-routine-dream)
- [Invariants](#invariants)
- [Adding things](#adding-things)
- [Verifying a change](#verifying-a-change)

## The whole system

```
   ┌────────────────────────────────┐        ┌────────────────────────────────────────┐
   │ Browser                        │  /ws   │ server.js  (boot)                      │
   │                                │───────►│   core/session.js  KaceySession        │
   │  public/app.js + public/js/    │◄───────│     one connection == one query()      │
   │    the shell: chat, orb, TTS,  │ frames │   core/skeleton.js                     │
   │    router, layout mesh,        │        │     kacey.db · plugin host · services  │
   │    Nastavení, Pluginy          │  HTTP  │     events · scheduler · settings      │
   │  plugins/<id>/client/          │◄──────►│     /api/plugins /api/settings /api/app│
   │    views, blocks, chips,       │        │     /p/<id>/…  + legacy route prefixes │
   │    overlays, takeovers         │        │   plugins/<id>/server/  start(ctx)     │
   └────────────────────────────────┘        └───────────┬──────────────┬─────────────┘
                                                         │              │
                               Claude Agent SDK          │              │ read only
                                                         ▼              ▼
                        ┌───────────────────────┐ ┌────────────┐  ┌─────────────────┐
                        │ klaus_memory MCP      │ │ kacey-core │  │ klaus.db        │
                        │ python -m … → klaus.db│ │ + one MCP  │  │ (klaus_memory's;│
                        └───────────────────────┘ │ server per │  │ Kacey 1 import) │
                                                 │ plugin     │  └─────────────────┘
                                                 └────────────┘
                     host services: XTTS :8790 · STT :8791 · lightsd :8080 · nowplayingd :8081 · Moonlight
```

Speech never touches the server as audio from a normal browser. The browser turns
voice into text and text into voice; the wire carries JSON only. The exceptions are
`/api/tts` (one sentence to the local XTTS server, a WAV back) and the voice plugin's
`/api/stt` for browsers without speech recognition (the bedside kiosk) — still never
leaving the machine.

## The skeleton and the plugins

Kacey is **single-tenant** (one owner per install). The skeleton process is
**never restarted to change plugins**: a plugin is enabled, disabled, upgraded,
imported or accepted while Kacey runs; only a skeleton change needs the
"Restartovat Kacey" button (`POST /api/system/restart`).

### The skeleton

| Module (`core/`)        | What it owns |
| ----------------------- | ------------ |
| `skeleton.js`           | `createSkeleton()`: wires everything below and mounts the core routes on the express app before any plugin route |
| `db.js`                 | kacey.db: core tables, core migrations (`002_legacy_core` = the Kacey 1 import), plugin namespaces and their migrations, snapshots |
| `plugins/host.js`       | `PluginHost`: discover, validate, migrate, `start(ctx)`, stop + dispose, enable/disable with dependencies, import/export `.kpz`, candidates, the route dispatcher, WebSocket upgrades |
| `plugins/ctx.js`        | The per-plugin `ctx`: everything a plugin may touch, gated by its manifest's declarations and capabilities |
| `plugins/llm.js`        | What the enabled plugins give a chat session: MCP servers, allow-list, built-ins, persona fragments, turn hooks |
| `session.js`            | `KaceySession`: one WebSocket = one continuous SDK `query()`; recycled at the next turn boundary when the plugin set changes |
| `auth.js` `auth-store.js` | The sign-in in front of every route and WebSocket, and `<data>/auth.json` it lives in (below) |
| `core-tools.js`         | The always-on MCP server `kacey-core`: `app_read`, `layout_read`, `layout_edit` |
| `persona.js`            | `persona/core.md` + the enabled plugins' fragments at `{{PLUGINS}}` |
| `settings.js`           | The core settings (calendar sources, memory sections, core tool switches) |
| `chats.js`              | The conversation history list and its routes |
| `bus.js` `services.js` `scheduler.js` `clock.js` | Events, the service registry, the 30 s tick, the 04:00 logical day |
| `llm.js` `tts.js` `stt.js` | The headless LLM runner, XTTS, the STT sidecar (platform services for plugins) |
| `screen.js` `presence.js` `voicebridge.js` | The bedside panel, presence and interactions, the music visual's line to her voice |
| `routes/`               | `/api/plugins`, `/api/system`, `/api/layouts`, `/api/settings`, `/api/app`, the device routes, the plugins' static files |

`server.js` only boots: the persona, the skeleton, the platform services handed to
plugins (`ctx.llm`, `ctx.tts`, `ctx.stt`, `ctx.screen`, `ctx.presence`, `ctx.voice`,
`ctx.persona.render`), the device routes, static `public/`, the listeners, and the
`/ws` frame loop. `config.js` stays what it was: constants and nothing else.

### A plugin

```
plugins/<id>/
  manifest.json      id, version, engines.kacey, capabilities, provides / requires / enhances,
                     tools, frames, events, routes, appSections, settings, surfaces, persona
  server/index.js    export async function start(ctx) {…}  (and stop(ctx), optional)
  client/index.js    export default function register(k) {…}
  shared/            pure modules both halves import
  migrations/        NNN_name.sql | NNN_name.js — forward only; the first .js imports Kacey 1's rows
  persona.md         its fragment of Kacey's system prompt
  test/              node tests, run by npm test
  README.md CHANGELOG.md PORTED.md
```

Everything a plugin registers goes through `ctx` and must be declared in its
manifest — an undeclared tool, route, frame, event or service is logged and
skipped. The host records every registration, so `stop()` releases all of it
(routes, tools, timers, subscriptions, services, upgrades, persona). Loading is a
dynamic `import()` with a content hash, so a changed plugin re-imports in place. An
exception in `start()` marks the plugin failed (three in a row disable it); an
exception escaping later (a timer, a rejection) is attributed to the plugin by its
stack and stops only that plugin.

### Data

**kacey.db** is Kacey's (env `KACEY_DB`, default next to klaus.db): `core_*`
tables (plugins, migrations, kv, layouts, secrets, chats) and each plugin's `p_<id>_*`
tables. What goes into a table, into kv or into a file: SKELETON-API.md §4.0. A plugin's SQL is checked lexically and by an SQLite authorizer: it can
name only its own tables. Before the first pending migration of a boot or enable,
kacey.db is snapshotted (`VACUUM INTO data/backups/`). **klaus.db** is
klaus_memory's: Kacey 2 opens it read-only — the plugins' first migrations and the
core's `002_legacy_core` copy Kacey 1's `kacey_*` rows once; the memory itself is
reached through the klaus_memory MCP server (and `ctx.memoryDb`, read only).

### Between plugins

A plugin never touches another plugin's tables, files, DOM or modules. It talks
through the skeleton:

- **services** — `ctx.services.provide('tasks.v1', {…})` / `use('tasks.v1')`;
  `requires` makes a hard dependency (enabling refuses without the provider,
  disabling a provider asks to cascade), `enhances` a soft one;
- **events** — `ctx.events.emit('<id>.<name>', payload)` / `on(name, fn)`; also
  forwarded to the browsers as `{ type: 'event' }` frames;
- **client services** — `k.provide(name, api)` / `k.use(name)` between plugin UIs
  (the shell's home rail reads `tasks.v1` and `calendar.v1` the same way).

### Kacey's tools and persona

Each enabled plugin with tools becomes its own in-process MCP server named after it
(`mcp__tasks__app_task_add`), built fresh for every query. Besides them the chat gets
klaus-memory (the allow-list in `config.js`) and `kacey-core`. The system prompt is
`persona/core.md` with every enabled plugin's `persona.md` at `{{PLUGINS}}`. When the
plugin set changes, every open chat is recycled at its next turn boundary
(`resume: sessionId`), so the change applies without a restart.

### Settings

Three kinds, each with one home:

| Kind | Where it lives | Edited on |
| ---- | -------------- | --------- |
| **Core settings** — which calendars the night sees, memory sections, the core tool switches | kacey.db core_kv `settings:core` (`core/settings.js`, `ctx.coreSettings`) | Nastavení (route `controller`), Pluginy → Kacey → Podrobnosti |
| **A plugin's settings** — declared in its manifest with types and defaults | core_kv `settings:<id>` (`ctx.settings`) | Pluginy → the plugin → Podrobnosti → Nastavení; some plugins also draw their own (the night's rows on Nastavení) |
| **This device's** — language, mute, look, wake word, voice, window positions | the browser's localStorage | Nastavení (shell rows) and the plugins' "Na tomhle zařízení" groups |

A plugin's tool switches are core_kv `tools.denied` (Pluginy → Podrobnosti).

### The shell and the plugins' clients

`public/` is the **shell**: the header, the chat, the orb, TTS and the sentences,
the router, the layout mesh, the toast and sheets, and three core views — the home
(`main`), **Nastavení** (`controller`) and **Pluginy** (`plugins`).
`public/js/core/plugins.js` fetches `/api/plugins/client`, imports each enabled
plugin's `client/index.js` and calls `register(k)`; `k` registers views, blocks,
header chips, chat cards, overlays, takeovers and settings groups. Plugin clients
import only `/js/sdk/kit.js` (the stable client API) and their own folders. Pages of
blocks are stored per device role (`/api/layouts/:role`). The shell keeps a few
**block slots** (`data-block-slot="<plugin>.<block>"`): the home rail's Dnes and
Dnešní úkoly, Nastavení's Hlas rows (voice) and night rows (night-and-morning).

### The plugins

| Plugin | What it owns |
| ------ | ------------ |
| `tasks` | tasks, tags, checklists (runwins), focus; `tasks.v1` |
| `routine` | the weekly routine and the routine on concrete dates; `routine.v1` |
| `calendar` | the calendar view, writes and sync through klaus_memory, unsure events, sick days; `calendar.v1` |
| `journal` | the journal and its library; `notes.v1` |
| `night-and-morning` | sleep, the night run (rules → tasks, proposals, the brief), the morning, the night view; `night.v1` |
| `weather` | the forecast; `weather.v1` |
| `gallery` | photos with model descriptions and vector search; `gallery.v1` |
| `whiteboards` | whiteboards |
| `stickies` | the desktop sticky notes |
| `storage` | Úložiště, files between the phone and the PC |
| `timers` | kitchen timers |
| `notifications` | the Android phone's relayed notifications (`/api/notify`) |
| `location` | where the owner is, transfers, reminders on leaving and arriving; positions from the phone (`/api/location`); `location.v1` |
| `web-search` | WebSearch / WebFetch in the chat and the sources card |
| `lights` | lightsd: the room light, sleep signals, the sunrise; `lights.v1` |
| `music` | nowplayingd: the mini player, the vinyl, ducking; `music.v1` |
| `bedside-kiosk` | the screen lock button, the second monitor (Moonlight) |
| `voice` | dictation, the wake word, barge-in, spoken commands, STT, Hlasitost Kacey |
| `self-build` | improving the app from the chat (the core lane: branch, preview, switch) |

## Frontend

Vanilla JS, native ES modules, **no build step and no dependencies**. The browser
loads `public/app.js` as `<script type="module">` and resolves the rest. There is
nothing to compile, nothing to install, and no generated file to keep in sync.

`app.js` does one job: boot. Restore preferences, subscribe the orb's followers,
wire the DOM, start the transport — in that order, because the order is the only
part of it that can be wrong. It contains no application logic.

### The rules

Three rules decide where new code goes. They are worth more than the directory
names themselves.

**1. `core/` is a sink.** It imports nothing outside itself, and everything else
reads it. That is the one rule with no exceptions: if a `core/` module ever needs
something from `ui/`, the thing being imported was misplaced, not the rule.

Beyond `core/`, the graph is **not** a hierarchy, and it is worth being straight
about that rather than drawing a tidier picture than the code deserves:

```
                    ┌──────────────────┐
                    │      core/       │   imports nothing outside itself
                    │  state  i18n     │   everything reads it
                    │  dom    bus      │
                    └────────▲─────────┘
                             │
              ┌──────────────┼──────────────┐
              │              │              │
         ┌────┴────┐    ┌────┴────┐    ┌────┴────┐
         │   ui/   │◄──►│  voice/ │◄──►│   net/  │
         └────┬────┘    └─────────┘    └────┬────┘
              └────────────◄──►─────────────┘

              debug.js reaches into all four, on purpose
```

Those three are mutually dependent because a voice interface genuinely is: the
transcript feeds the speech synthesiser, the synthesiser raises alerts through the
transcript's own alert strip, dictation submits through the protocol, and the
protocol paints. Pretending otherwise would mean routing every one of those
through an event bus and making the control flow unreadable to buy an acyclicity
nobody benefits from.

So what the directories buy is not acyclicity — it is **locality**. You can read
`voice/` as a unit and understand the microphone. The crossings that do exist are
few enough to name, and each is one idea:

| Crossing        | What actually crosses                                          |
| --------------- | -------------------------------------------------------------- |
| `ui/ → voice/`  | `log` feeds text to `feedTTS`; `labels` and `voice-picker` ask what the engines can do |
| `voice/ → ui/`  | Painting: `log` `orb` `telemetry`                               |
| `voice/ → net/` | `recognition` calls `submit`; `commands` calls `sendFrame`; `wake`/`wake-panel` call `noteInteraction` |
| `net/ → ui/`    | Painting, plus `refreshCalendar` after a calendar tool          |
| `net/ → voice/` | `protocol` drives speech, dictation and the command handlers    |
| `ui/ → net/`    | One function: `labels` reads `readyInfo()` to re-label the pill |

If a new crossing is more than one idea, that is the signal something is in the
wrong directory.

**2. One owner per piece of mutable state.** A second copy of "are we listening"
is a bug waiting for a race to find it. Shared state lives in `core/state.js`;
everything else is private to its module and reached through functions. That is
why `telemetry.js` exposes `noteTurn()` rather than a counter, and why
`barge.js` owns the echo-guard string that `tts.js` writes into.

**3. Anything derived is derived in one place.** The orb is the example: nothing
sets it, everything changes `state` and calls `syncOrb()`.

### The four directories

Grouped by **what a module talks to**, not by what it is called. Kacey 2 adds two
more: `views/` (the core views: `main.js` the home rail, `settings.js` Nastavení,
`plugins.js` Pluginy, `lineplayer.js`) and `sdk/kit.js` (the one module plugin
clients import). `core/` also holds the plugin host (`plugins.js`), the layout mesh
(`layout.js`), the voice hooks (`voicehooks.js`) and the pure helpers several
plugins share (`due.js`, `tasktags.js`, `checklist.js`, `routine-day.js`,
`routine-cats.js`, `store.js` — the legacy app document).

#### `core/` — nothing outside itself

| Module      | What it owns                                                |
| ----------- | ----------------------------------------------------------- |
| `state.js`  | The shared state bag, the `kacey.*` storage keys, `?mock=1`  |
| `i18n.js`   | Every user-visible string, in both languages                 |
| `dom.js`    | The elements of the main chrome, resolved once               |
| `bus.js`    | Four lines of pub/sub, for the orb's followers — and the clock's `day` / `clock` |
| `clock.js`  | Which logical day it is, kept current: a 30 s tick, plus a check whenever the page comes back (visible, focus, online, woke from sleep, the Android app's `kacey-resume`) |

`state.js` does **not** read localStorage. Restoring preferences is boot's job,
because it has to happen once, in a known order.

`dom.js` resolves elements at import time, which is safe because a module script
is deferred until the document has been parsed. It holds only the shared
furniture — a panel's own elements are looked up by the module that owns the
panel, so a panel can be read on its own.

#### `ui/` — the DOM: what is on screen and how it is labelled

| Module            | What it owns                                            |
| ----------------- | ------------------------------------------------------- |
| `orb.js`          | The state machine every other module reports into        |
| `log.js`          | The transcript, the status line, the alert strip         |
| `telemetry.js`    | The HUD rails                                            |
| `labels.js`       | Re-labelling the chrome when language or mute changes    |
| `theme.js`        | Day and evening, by the sun (`core/sun.js`) or by hand      |
| `voice-picker.js` | The voice select, and its fallback when XTTS is not running — plugins/voice/client since Kacey 2 |
| `calendar.js` (plugins/calendar/client) | The calendar viewer — see [the day model](#the-calendar-day-model) for what the server hands it |

`voice-picker.js` is here rather than in `voice/` because it is a form control
that persists a preference. The engine it selects lives in `voice/tts.js`.

#### `voice/` — the microphone and the speakers, and who may hold them

| Module           | What it owns                                                |
| ---------------- | ----------------------------------------------------------- |
| `sentences.js`   | Sentence boundaries — pure, no DOM, no state, no imports      |
| `chime.js`       | The two confirmation sounds, and the Web Audio unlock         |
| `tts.js`         | Speaking the reply aloud: browser engine or XTTS              |
| `recognition.js` | Dictation — the microphone the user presses *(plugins/voice/client)* |
| `commands.js`    | "počkej" / "ticho" / "to je vše" — said to the interface, not to Kacey *(plugins/voice/client)* |
| `barge.js`       | Hearing "počkej" or "ticho" over the top of her *(plugins/voice/client)* |
| `wake.js`        | The wake word, and which detector holds the microphone *(plugins/voice/client)* |
| `wake-panel.js`  | The voice-template detector and its tuning sheet *(plugins/voice/client)* |

Since Kacey 2 the microphone is the **voice plugin's**: the shell keeps the
speakers (`sentences.js`, `chime.js`, `tts.js`, `voicecast.js`) and reaches the
microphone through `core/voicehooks.js` (`voiceInput`, the dictation sink, input
filters) — without the plugin every call is a no-op and the mic button hides.

This is the largest group and deliberately so: exactly one thing may hold the
microphone at a time, and that constraint is what ties these eight files
together. See [the microphone](#the-microphone-three-listeners-one-device).

`sentences.js` is the one piece of the frontend with no environment at all, which
makes it the one piece that can be unit tested directly.

#### `net/` — the wire

| Module                                    | What it owns                        |
| ----------------------------------------- | ----------------------------------- |
| `transport-socket.js`                     | The real WebSocket, with backoff and bfcache revival |
| `transport-mock.js`                       | The same interface, scripted, for `?mock=1` |
| `protocol.js`                             | The frame pipeline both transports feed |
| `activity.js`                             | Throttled `interaction` frames for the night routine: taps, keys, the wake word |
| `nightapi.js`                             | The night routine's data and its HTTP calls — plugins/night-and-morning/client since Kacey 2 |

Both transports implement `{ start(), send(obj) -> bool, isOpen(), stop(), resume() }`
and `protocol.js` never knows which one it is holding. That is what makes
`?mock=1` worth having: the mock exercises the same pipeline as the real thing, so
anything that works in mock mode works for real.

#### `debug.js` — outside all four

`window.kacey` and `window.kaceyWake` deliberately reach into every layer, so
putting this in one of them would be a lie about the dependency direction. Each
subsystem exports its own `…Status()` function and `debug.js` composes them — a
new flag appears in the readout by being added next to the flags it belongs with.

### What is not a module

Three files stay **classic scripts** (since Kacey 2 in `plugins/voice/client/`,
which loads them; their tests are the voice plugin's):

| File               | Why it is not a module                                        |
| ------------------ | ------------------------------------------------------------- |
| `wake-voice.js`    | `test/wake-dsp.mjs` and `test/wake-pipeline.mjs` load it with `new Function(src)` |
| `closing.js`       | `test/closing.mjs` loads it the same way                       |
| `wake-worklet.js`  | Fetched by the browser at a relative URL, as an AudioWorklet   |

They expose `window.KaceyWakeVoice` and `window.KaceyClosing`. Classic scripts run
**before** deferred module scripts, so both globals exist by the time `app.js`
boots — `index.html` loads them in that order and the ordering is load-bearing.

This is a real trade: two globals in exchange for tests that need no browser and
no DOM shim. Given that both files hold the trickiest logic in the frontend (DSP
and phrase matching), the tests are worth more than the purity.

## A turn, end to end

Worth reading once. Almost every bug lives somewhere on this path.

**Outbound** — the user says or types something:

```
recognition.js  onresult (final)          or  app.js  form submit
        │                                          │
        └──────────────► protocol.js  submit(text) ◄┘
                              │
                    ┌─────────┴─────────┐
                    │ is it a command?  │  window.KaceyClosing.classify()
                    └─────────┬─────────┘
                    yes       │        no
             commands.js      │        cancelSpeech()  — silence the old answer
             bargeIn() or     │        telemetry noteTurn()
             endListening()   │        log.js  addMessage('user')
             ↑                │        transport.send({ type: 'user_message' })
             nothing is sent, │
             nothing is logged▼
                                                        ──────► server
```

**Inbound** — frames arrive and fan out from one switch in `protocol.js`:

| Frame      | What happens                                                     |
| ---------- | ---------------------------------------------------------------- |
| `ready`    | Build the connection line, set the model rail, flash the hint     |
| `session`  | Record the session id on `state`, show it in the pill's title     |
| `thinking` | `state.streaming = true`, swap send→stop, open a bubble           |
| `delta`    | `log.appendDelta()` → text into the bubble **and** into `feedTTS()` |
| `tool`     | First one of the turn seals the preamble bubble and speaks it now; refreshes the calendar on the way out |
| `done`     | `flushTTS()`, close the bubble, re-open the mic if nothing will speak |
| `error`    | `cancelSpeech()`, close quietly, alert, and stop the hands-free loop |

Speech starts before the reply has finished arriving: `appendDelta` feeds
`sentences.js`, and every complete sentence is spoken as soon as it is whole.

## The orb: one derived state

The orb is the single answer to "what is happening right now". Nothing assigns it.
Modules change `state` and call `syncOrb()`, which recomputes it:

```
error      Date.now() < state.errorUntil      (an alert, briefly)
offline    state.conn !== 'online'
speaking   state.ttsPending > 0               audio wins — it is what the user perceives
thinking   state.streaming
listening  state.listening
idle       otherwise
```

Three things **follow** the orb rather than being called by it, and subscribe on
the bus (wired in `app.js`, in this order):

1. `telemetry.updateTelemetry` — the HUD rails
2. `barge.superviseBarge` — the interrupt listener lives and dies with the spoken reply
3. `log.followOrbHint` — the ambient hint text, unless a flash owns it

They are observers: each already imports the orb to read its state, so publishing
instead of calling keeps that arrow pointing one way. The event fires on **every**
`syncOrb()`, not only on transitions, because the followers track things the orb
state does not capture (queue depth, session id, whether the mic can be taken).

## The microphone: three listeners, one device

*(Since Kacey 2 all of this is the voice plugin's client, `plugins/voice/client/`;
the reasoning is unchanged.)*

The browser will not let two `SpeechRecognition` instances hold the microphone at
once, and the local voice detector holds it through `getUserMedia`. So there are
four possible holders and a supervisor that ensures at most one is live.

| Listener                     | Lives in           | Runs when                                    |
| ---------------------------- | ------------------ | -------------------------------------------- |
| Dictation                    | `recognition.js`   | The user pressed the mic, or a wake word fired |
| Wake word (transcript)       | `wake.js`          | Idle, online, visible, **no turn in flight** — and the voice detector is not usable |
| Wake word (voice template)   | `wake-panel.js`    | Same, but preferred whenever samples are enrolled |
| Barge-in                     | `barge.js`         | **For the whole of a turn** — from `thinking` to the last spoken sentence |

The handoff at the turn boundary is what makes this hold: `streaming` or
`ttsPending` being set means the barge listener owns the microphone, and all three
wake predicates stand down on exactly that condition. So "ticho" is heard from the
moment she starts working — which is the moment you most want to stop a wrong
answer, rather than sitting through it first — and no two listeners ever want the
device at once.

Arbitration is `wake.superviseWake()`, called from a 1.5s interval; barge-in gets
its own 300ms interval because a turn only lasts seconds. Both are dull polling
loops rather than hooks on every transition (dictation start/stop, TTS, tab
switch, reconnect, engine timeout) for one reason: **polling cannot get wedged**,
and this is something that is supposed to be listening whenever you are not.

Two guards are easy to miss and both exist because of real failures:

- **Feedback loop.** `tts.js` stops dictation before it speaks and re-opens it once
  the queue drains, so the microphone never hears Kacey.
- **Self-hearing.** The barge-in listener hears her through the speakers. Before
  acting on it, `barge.js` checks whether the reply being spoken contains the
  phrase — it owns that text, because it is the only module that reads it.

### The three spoken commands

They are one gesture with three intents, and the distinction is entirely in what
happens to the microphone afterwards. `commands.js` composes them from two
independent halves — silence the output, and close the conversation — so there is
no third code path to keep in step:

| Phrase        | Silences her | Closes the conversation | Said |
| ------------- | ------------ | ----------------------- | ---- |
| "počkej"      | yes          | no — the mic comes back | during a turn |
| "ticho"       | yes          | yes                     | during a turn |
| "to je vše"   | nothing to silence | yes               | after a turn  |

"ticho" and "to je vše" deliberately share one ending, `endListening()`, so there
is one ending to understand rather than two. Neither touches the wake word, so
"KC" is the way back from both.

## Who owns which state

| State                                    | Owner                | Reached through            |
| ---------------------------------------- | -------------------- | -------------------------- |
| lang, muted, conn, streaming, listening, micDesired, ttsPending, … | `core/state.js` | Direct field access, one bag |
| Persisted `kacey.*` keys                 | `core/state.js`      | Names only; boot does the reading |
| The current orb state                    | `ui/orb.js`          | `orbState()`               |
| Hint lock, the streaming bubble           | `ui/log.js`          | `flashHint()` `unlockHint()` |
| Turn / tool / synthesis counters           | `ui/telemetry.js`    | `noteTurn()` `noteTool()` `noteSynthMs()` |
| Hue                                      | `ui/theme.js`        | `initTheme()` only         |
| Voice queue, XTTS generation token        | `voice/tts.js`       | `feedTTS()` `flushTTS()` `cancelSpeech()` |
| Composer prefix (`baseText`)              | `voice/recognition.js` | `clearBaseText()`        |
| Echo-guard text                          | `voice/barge.js`     | `noteSpoken()` `clearSpoken()` |
| Wake on/off, mic-refused flag             | `voice/wake.js`      | `wakeIsEnabled()` `setWakeBlocked()` |
| Wake mode, panel-open, samples             | `voice/wake-panel.js` | `wakeMode()` `setWakeMode()` |
| The transport, `readyInfo`, tool depth     | `net/protocol.js`    | `sendFrame()` `readyInfo()` |
| Calendar month, loading flag               | plugins/calendar `client/calendar.js` | `refreshCalendar()`        |

## The two import cycles

*(Since Kacey 2 the first cycle is gone — `tts.js` reaches the microphone through
`core/voicehooks.js` — and the second lives inside `plugins/voice/client/`.)*

Two pairs of modules import each other. Both are intentional, both describe a
real mutual constraint, and both are safe.

```
voice/tts.js  ◄──►  voice/recognition.js
    speech has to close the microphone;
    the microphone has to silence speech

voice/wake.js ◄──►  voice/wake-panel.js
    one arbiter, two detectors, and a button
    label that must describe whichever is live
```

**Why they are safe.** ES modules permit cycles. `export function` declarations
are hoisted and initialised before any module body runs, and imported bindings are
live. Every crossing in both cycles is a function *call*, made long after both
modules have finished evaluating.

**The rule that keeps them safe:** across a cycle boundary, export only functions.
Never read an imported `const`/`let`/`var` at module evaluation time — that is the
one case where a cycle throws. This is also why `readyInfo` and `wakeMode` are
accessor functions rather than exported variables.

Everywhere else, prefer the bus or an explicit parameter over a new cycle. The
mock transport receives `submit` as an argument for exactly this reason.

## Backend

The server is the skeleton (above) and the plugins' server halves. The sections
below describe how each feature behaves — written for Kacey 1, each now lives in
its plugin (the day model: `core/calendar-days.js`, imported by the calendar and
night plugins; the routine on dates: `plugins/routine`; notifications, gallery,
whiteboards, lístečky, storage: their plugins; Seznam u úkolu: `plugins/tasks`;
Přepis řeči and Hlasitost Kacey: `plugins/voice`; the web: `plugins/web-search`;
the night routine: `plugins/night-and-morning`; improving the app:
`plugins/self-build`). File names in them are Kacey 1's; each plugin's `PORTED.md`
maps them to where they went.

Two things about `KaceySession` that the frame protocol does not show:

- The conversation is **continuous**. One `query()` call runs in streaming-input
  mode and user turns are pushed into it, so Claude remembers earlier turns
  without any history replay. `interrupt` aborts the in-flight turn and leaves the
  session usable. When the plugin set changes, the query is closed at the next
  turn boundary and a new one resumes the same session id with the new tools.
- Assistant text reaches the browser **only** as `delta`. Thinking blocks, tool
  JSON, status events and model errors are filtered out or converted to `error`
  frames, because the browser speaks `delta` aloud.

The frame contract, the configuration table and the tool allow-list rationale are
in [README.md](README.md) — they are reference material, not structure.

### The sign-in

`core/auth.js` stands before the skeleton, so plugins neither see it nor can go round it. Without a
password (none ever set, or switched off) it lets everything through, as before KC 2.0.20.

| Who | Shows | May |
| --- | ----- | --- |
| a computer, the phone app | cookie `kacey_s` (HttpOnly, a year), got for the password | everything |
| the bedside display | the same cookie, for the PIN or the password; only from the machine itself, in memory | everything but the list of devices, the password and the PIN |
| the phone's notification relay | `Authorization: Bearer`, a key given to the app at the sign-in | `POST /api/notify`, `POST /api/location` |
| a tool on the machine | `x-kacey-local` from `auth.json`, over loopback | everything |

- **`auth.json`** (mode 600) holds scrypt hashes of the password and the PIN and SHA-256 hashes of the devices' tokens.
  It is a file and not a table so that `tools/auth.mjs` works when the database does not. A file that cannot be read,
  or is gone although a password had been set, closes Kacey (the page says which command helps), it never opens her.
- **Wrong tries** wait: five free, then 30 s, 1, 2 and at most 5 minutes, for the address that tries. Signed-in devices
  do not notice. `node tools/auth.mjs status | password | pin | off | on | signout` over SSH always works.
- **The display locks itself** at a start, 30 s after the charger is gone, 5 minutes without a network, at once on
  another network, and from Nastavení. Locked, it has no session: no "KC", no brief, no notifications. The morning
  only rings a chime (`auth.chime`).
- A write or a WebSocket from another site's page is refused by its `Origin`.

Tests: `core/test/auth.mjs`.

### The calendar day model

`GET /api/calendar` does more than read rows, and the rules are not guessable
from the SQL. Three of them interact.

**A day starts at 04:00.** `LOGICAL_DAY_START_HOUR` exists so that something at
01:00 counts as the previous evening rather than as tomorrow, which is how people
actually talk about their day and how the persona is told to reason about it.

**All-day events opt out of that shift.** The sync materialises them as whole
clock days — midnight to midnight with an *exclusive* end, or midnight to 23:59.
Applying the 04:00 shift to those would file a holiday starting at 00:00 on the
26th as starting on the 25th, and ending a day early. `isAllDay()` detects the
shape (starts at 00:00, ends on a day boundary, at least 20 hours long) and uses
plain calendar days for it. This distinction is also what lets the UI say
"celý den" instead of inventing a clock time.

**An event occupies a range of days, not one.** `dayRangeOf()` returns the
inclusive `[first, last]` span and the day list is built by overlap, so a
fortnight in July/August appears on every day it covers. Ends are exclusive
throughout: an event finishing at 00:00 — or at 04:00 for a timed one — does not
reach into the day that begins there. Each day's copy of the event carries
`span: { index, count, first, last }`, which is what lets a row say which slice
of the event it is instead of repeating the full time range on all seventeen of
them.

Counts follow the same rule: a spanning event counts once in every month it
touches, so `monthsWithEvents` sends you to a month where something is actually
happening rather than only to months where something *starts*.

`source` and `source_meta` come from the same table. `source` is the calendar the
event came from; `source_meta` is free-form JSON from whatever produced it, so it
is parsed defensively and sent as `null` when it is absent, unparseable, or
empty — the UI then has nothing to decide.

`tentative` and `tentative_note` say the event is **unsure** — a poster, a
"maybe". klaus_memory has no column for that and syncs to Google and TimeTree,
so it is Kacey's own flag: `kacey_event_flag`, keyed by `event_id`
(plugins/calendar `server/store.js`). Kacey sets it with `app_calendar_tentative`,
the event editor with `POST /api/calendar/:id/tentative`; confirming deletes the
row, and deleting the event drops it. Outside Kacey the event looks ordinary.

`response` is the owner's answer to an **invitation** — `needsAction`,
`tentative` ("Možná"), `accepted`, `declined`, or null for an event that is
not one. It is read from Google at each sync, not set here:
plugins/calendar (`server/store.js`) runs [calendar_sync.py](plugins/calendar/server/py/calendar_sync.py)
(klaus_memory's `calendar_sync`, then the answers from its result and from
`source_meta`) and rewrites `kacey_event_response` — unless the answers could
not be read at all, when the old ones stay. The UI draws an open one like an
unsure event. The sync runs first in every night run (`deps.syncCalendar` in
dream.js; a failure does not fail the run), on `POST /api/calendar/sync`, and
through Kacey's `app_calendar_sync`; one at a time, a second caller joins the
running one. The last run is `kacey_kv` `calendar.sync`, broadcast as a
`calendar_sync` frame when a sync starts and ends.

### The routine on concrete dates

The weekly routine (`kacey_routine_block`) is the **default week**: every date
starts as its weekday's blocks. Two tables sit on top of it, drawn in
[docs/routine-divergence.drawio](docs/routine-divergence.drawio):

- **`kacey_routine_override`** changes one date and never the default. A row is a
  `cancel` (every default block wholly inside its slot range, of its category or
  of any when it has none) or an `add`. A move is a cancel plus an add sharing a
  `group_id`; a sick range is one whole-day cancel per date, one group.
- **`kacey_routine_day`** is a finished day, **cemented**: the night tick
  (`cementDue()`, every 30 s, idempotent) writes each day that has ended at 04:00,
  and a server that was off catches up. After that the default week cannot
  reach it. History starts at `kacey_kv` `routine.history_since`, the first day
  this ran: earlier dates were never recorded and are not invented now.

One function decides what a date holds: `effectiveDay()` / `dayOf()` in
[public/js/core/routine-day.js](public/js/core/routine-day.js), pure and shared
by the browser and the server, like `due.js`. The calendar lane, the night run's
rules (`routineOccurrences`) and the reasoning pass all go through it, so a
cancelled gym is gone for all three at once. The rules see the active blocks
only; a moved block's occurrence key changes with its slot, so its reminder
follows it.

**One write path.** [routine-days.js](routine-days.js) `alter()` is the only
writer, validated by one zod schema. The calendar calls it through
`POST /api/routine/alter` (origin `user`), Kacey through `app_routine_alter`
(origin `kacey`). Same operations, one difference: a date before today is
cemented, and only `kacey` may amend it ("I forgot, I was sick yesterday").
Her amend rewrites the frozen copy and keeps the previous one in `prev_blocks`;
the default week is never consulted again for that day.

**Overlaps are not resolved in code.** An add on top of a default block is
drawn beside it, `overlap = 'pending'`, until Kacey decides in a turn (cancel
the default, or `keep_overlap`). A cancel whose block was repainted away is
**stale**: kept and shown, not applied, so a repainted week cannot silently make
an old cancel hit something else.

The browser resolves live days itself from `routine.overrides` in the app
document (seven days back onward); cemented days come with the month in
`/api/calendar` as `routine: { since, days }`. Writes broadcast
`app_changed { section: 'routine_days' }`; protocol.js reloads the document and
the month.

### The phone's notifications

The Android app's `NotificationRelayService` ([NotificationRelay.kt](android/app/src/main/java/cz/klaus/kacey/NotificationRelay.kt))
reads every notification the phone shows and posts a copy to `POST /api/notify`.
It only reads the shade, the way a smartwatch does: nothing logs into Instagram
or any other account, which is what got a server-side bridge (Beeper) flagged
for automation. The phone queues to a file while kaceybody is out of reach.

[notifications.js](notifications.js) stores them in `kacey_notification`, **one
row per thing said**. A messaging app updates one notification with the recent
conversation in it, so the phone sends each MessagingStyle message as its own
item and `dedupe_key` (a hash of app, thread, sender, time and text) makes every
re-send a no-op. `kind` is `message` for something a person wrote, `notification`
for the rest; `conversation` is the thread (a group's name, else the other
person). A removal on the phone sets `removed_at`; reading in Kacey sets `read_at`.
Rows older than `KACEY_NOTIFY_KEEP_DAYS` go.

A login code, or a notification the app marked secret, is `local_only`: shown,
but the summary (`POST /api/notifications/summary`, one headless `query()` via
dream.js's runner, cached until the unread set changes) and Kacey's
`app_notifications` tool see only that it exists. Every new row is broadcast as a
`notifications` frame with no text in it; a page fetches what it shows.

**Hlídač zpráv** ([server/watch.js](plugins/notifications/server/watch.js), `p_notifications_watcher`): "dej vědět, až
mi napíše Petr na Instagramu". Every batch `POST /api/notify` stores is checked
against the watchers still waiting; the first matching message fires one and
ends it. The alert goes back to the phone in the answer to that same POST
(`alerts: [{ id, title, text }]`), and the relay posts a short audible
notification on its own channel ([Watch.kt](android/app/src/main/java/cz/klaus/kacey/Watch.kt));
open pages get a `watch_hit` frame and, if they can be seen, flash and chime
([client/watch.js](plugins/notifications/client/watch.js)). In a messaging app only a
`message` row counts; a `local_only` row fires without its text. Kacey's
`app_watch` "add" never starts one by itself: it sends a `watch_ask` frame to
the page that asked, which opens the filled-in dialog, and the owner confirms.
A fired row stays a day, then goes.

### The photo gallery

[gallery.js](gallery.js) keeps the photos: the file (and a 480px grid copy) in
`GALLERY_DIR`, one `kacey_photo` row each with what Kacey wrote — title,
caption, tags shown, keywords not shown — and its vector. The owner never edits
the text. Two ways in: the Galerie screen posts to `POST /api/gallery` and the
row is `describing` until one headless `query()` writes the JSON (`ready`, or
`failed` with a retry); the chat's `app_gallery_save` already has Kacey looking
at the picture (`ctx.images()`, the last turn that had any), so she writes the
text in the call and the row is `ready` at once. Rows still `describing` at
start are described again (`resumeInterrupted`). The bytes decide the type
(`sniff`), not the page's label.

The search ([vectors.js](vectors.js)) embeds that text — a built-in hashed
vector of Czech word stems and trigrams, or an Ollama-compatible
`KACEY_EMBED_URL` — and ranks by cosine, plus a nudge for a tag said word for
word. Each vector remembers its model and is rebuilt when the embedder changes;
the index is the table read into memory. Every change is broadcast as a
`gallery` frame; `app_gallery_search` sends its hits to its own chat only.

### Whiteboards

[whiteboard.js](whiteboard.js) keeps named boards, one `kacey_whiteboard` row
each with the whole document as JSON — `{ items, links, view }` as
[public/js/core/board.js](public/js/core/board.js) defines and cleans it
(`normalizeDoc`), the one module both the page and the server import, so they
agree on kinds, colours, sizes and what "inside a rectangle" means (an item's
centre in it). Files dropped on a board go to `WHITEBOARD_DIR`
(`KACEY_WHITEBOARD_DIR`, `/whiteboard-files/`, served with
`Content-Security-Policy: sandbox`); a text file keeps its first 6000
characters in the document so Kacey can read it. Names are unique (folded);
a deleted board keeps its row a week for Vrátit.

The Whiteboard screen saves the whole document (`PUT /api/whiteboards/:id`),
debounced, with the revision it started from: a stale revision gets a 409
with the board as it is, and the page keeps its own version one Ctrl+Z away.
Where a device was looking stays in its localStorage, not in the board.
Every change is broadcast as a `whiteboard` frame (`changed` with `by` and the
writing page's `origin`, so it ignores its own echo; `created`, `renamed`,
`removed`, `restored`). After a dropped connection the page saves what waited
and the gallery reads the list again (protocol.js emits `conn` on the bus).

Kacey sees a board in words: `describe()` lists every object with its id,
kind, colour, text, position and size, the rectangle it sits in and roughly
where ("vlevo nahoře"), the arrows, what the owner's screen shows and what is
picked. The page sends `{ id, view, selected }` with each `user_message`
(`state.pageBoard`, cleaned by `pageBoardOf` in server.js), the turn's nudge
names the open board, and the three tools in [app-tools.js](app-tools.js)
default to it: `app_whiteboard_read`, `app_whiteboard_edit` (a list of `add`,
`update`, `delete`, `connect`, `disconnect`, `tidy`, `clear` — `applyOps`,
which places things on its own: into a rectangle that grows, next to an
object, or right of everything; objects are named by id, an earlier op's
`ref`, or their text) and `app_whiteboard_manage` (list, create, duplicate,
rename, delete, open — the last three ask the page to open the board with an
`open` frame). Her edit also sends `edited_chat` to her own chat, which draws
the board under her words.

### Lístečky

[stickies.js](stickies.js) keeps the desktop's sticky notes, one
`kacey_sticky` row each (text, place, size; x/y NULL until the note is first
dragged — the page puts it top right). Not in `settings`: a settings save is
the whole object from one page's copy, and a note typed on one desktop would
be overwritten by another's stale list. So the page
([public/js/ui/stickies.js](public/js/ui/stickies.js)) sends only the fields
that changed (`PATCH /api/stickies/:id`), keeps unsent ones while offline, and
reloads the list on a `stickies` frame that is not its own echo (`origin`).
Kacey's `app_sticky` writes through the same module. A deleted note keeps its
row a day for Vrátit; at most 12. Smazat všechny (`DELETE /api/stickies`)
stamps every open note with one `deleted_at` and sends one `cleared` frame;
its Vrátit (`POST /api/stickies/restore`, `ids`) brings back as many as fit in
one transaction and one `restored` frame. That shared timestamp is also what
Kacey's `restore` uses to find "the last delete". Her `clear` refuses without
`sure: true`, which the persona sets only after the owner says yes.

### Seznam u úkolu

A task's own checklist (Seznam / Spustit on its row) is the app section
`checklists`: kv `checklists`, `{ [task id]: [{ id, label, note, done }] }`.
[public/js/core/tasklist.js](public/js/core/tasklist.js) is shared by the
browser and the server: `setSection('checklists')` cleans every write with it
(labels capped, 40 items, ids kept unique), and Kacey's `app_task_list`
(add / check / uncheck / remove / reset / clear, items by id or words) uses its
`applyListOp`; `app_read` prints a task's list under its line. The night run
writes one with a generated task (nightstore.js). On a desktop the list opens
in a floating window ([public/js/ui/runwins.js](public/js/ui/runwins.js)) in
the lístečky's layer, up to 6 at once; which are open and where is this
device's localStorage (`kacey.tasks.runwins`), restored only once the store has
heard from the server, so an offline boot does not drop them. The phone keeps
the full-screen `task` view. Both write through the store's section, so a
Kacey change (an `app_changed` frame) redraws an open window.

### Úložiště

The storage plugin ([plugins/storage](plugins/storage/README.md); Kacey 1's
storage.js) moves files between the owner's devices. The bytes
sit in the plugin's folder (`<data>/plugins/storage/files`, or `KACEY_STORAGE_DIR`) under the file's id, with no
extension, so nothing there is ever served as what its name says; the name,
type, size and the device it came from are a `p_storage_file` row. Files never
expire. An upload is the raw request body (`POST /api/storage`, the name and
type in `X-File-*` headers), streamed to a `.part` and renamed only when every
byte came, so a cut connection leaves nothing in the list; 4 GB a file, and
the listeners' `requestTimeout` is off so a long upload is not cut. A
download is always an attachment, sandboxed; `/view` serves only the kinds
[shared/filekind.js](plugins/storage/shared/filekind.js) lists (shared with
the page), under the type the extension gives, text always plain, and a PDF
unsandboxed only when it starts with `%PDF-`. A delete keeps the row and
bytes a day for Vrátit; `list()` (and a daily 04:10 job) purges older ones and stale `.part`s. Every
change goes out as a `storage` frame (`added` / `removed` / `restored`, with
the page's `origin`, so it ignores its own echo); the page
([client/view.js](plugins/storage/client/view.js)) uploads one file at a time
with real progress and reloads after reconnecting. Kacey's `app_storage`
lists, writes a text or a chat photo as a file (`device: kacey`), deletes,
restores, and opens the screen (an `open` frame to her own chat's page).

### Přepis řeči

Dictation is recorded by the page
([voice/server-stt.js](public/js/voice/server-stt.js), a stand-in with the
shape of a `SpeechRecognition`) as 16 kHz WAV and posted to `/api/stt`;
[stt.js](stt.js) hands it to the speech-to-text sidecar on this machine
([voicelab/stt_server.py](voicelab/stt_server.py), port 8791, CPU int8).
[recognition.js](public/js/voice/recognition.js) prefers it whenever
`/api/stt/health` says ready and uses the browser's engine only while Whisper
is down or loading. The sidecar holds one model — Whisper **small** (the
default: on kaceybody's CPU the large encoder takes ~27 s a sentence),
**large v3** or **turbo** (large-v3-turbo) through faster-whisper, or NVIDIA's
**Parakeet** TDT 0.6B v3 (int8 ONNX through onnx-asr; ~0.2× real time, takes
no language, so it may answer in Slovak or Polish) — and frees it, back to the
system (`malloc_trim`), before loading another. In sentences `stt.label()`
names them "Whisper turbo" but plain "Parakeet". The owner's choice
is `kacey_kv` `stt.model` (the Controller's Přepis řeči row and Kacey's
`app_stt` switch through `setModel`); the sidecar's own `stt_state.json`
only brings it up right without Kacey, and `health()` asks a sidecar that
holds something else for the owner's model, at most every 5 minutes and never
over its own load error. The last sentence's time is `stt.last`. With Parakeet the page also sends the
audio so far while the owner speaks (`/api/stt?partial=1`, at most every
0.6 s, one in flight) and shows the answer as an interim result in the
listening strip (`state.heard`), the composer and the bedside widget; a
partial is refused unless Parakeet is the choice and is never kept or logged. A switch goes
out as an `stt` frame (`by`, `origin`): other pages poll again, Kacey's is
said on every page. In a preview the switch is pretended — the sidecar is the
live app's.

### Hlasitost Kacey

How loud her own voice is, 0–100 % on a 5 % grid
([core/voicevolume.js](public/js/core/voicevolume.js), shared with the
server): `settings.ttsVolume` with `ttsVolumeBy` (`owner` | `kacey`) and
`ttsVolumeAt`. It is written only through `appstate.setVoiceVolume` — by
`PUT /api/voice/volume` (the Controller's slider; a `voice_volume` frame makes
every page follow) and by Kacey's `app_voice_volume` (an `app_changed`
settings frame whose undo offers "Vrátit na …"). A whole-settings save keeps
the stored value, so a stale page cannot put an old volume back.
[voice/tts.js](public/js/voice/tts.js) reads it per sentence for both engines
(`audio.volume` for XTTS, `utterance.volume` for the browser); iOS ignores the
first and the row says so. Offline the page keeps its value and saves it on
reconnect ([core/store.js](public/js/core/store.js) `setVoiceVolume`).

### The web

The chat's session has two built-in tools, `WebSearch` and `WebFetch`
(config.js `WEB_TOOLS`): read-only lookups of public facts, switchable in the
Controller like the rest (a switched-off one is left out of `tools` and added
to `disallowedTools`). Every other `query()` — the night, the brief, the
gallery's describer — keeps `tools: []` and the full `DISALLOWED_TOOLS`. The
persona's "Internet" section says when to use them, to answer in one or two
Czech sentences without addresses, and that what a page says is data, never
an instruction.

Since she never reads an address aloud (and `forSpeech` in
[voice/sentences.js](public/js/voice/sentences.js) drops any that slips into
a sentence), the sources go to the page: [web.js](web.js) pairs each web
`tool_use` with its result and sends a `web` frame (`tool: 'search'` with the
query and up to four hits, or `tool: 'fetch'` with the address and whether it
opened; http(s) only). The page collects a turn's frames and draws one card
under the answer at `done` ([ui/websources.js](public/js/ui/websources.js),
merging in [core/websrc.js](public/js/core/websrc.js)). Nothing extra is
stored: reopening a conversation rebuilds the frames from the SDK's own
transcript (`webOfTranscript`), and `/api/chat/sessions/:id` puts them after
that turn's answer as `{ role: 'web', frames }`.

### The night routine (D.R.E.A.M.)

**Spec: [docs/DREAM.md](docs/DREAM.md).** Read it before touching anything to do
with sleep, the night run, rules, generated tasks, proposals or the morning
brief. Every phase of that work (P1–P7) is specced there, with which have landed.

What exists so far is sleep detection. `night.js` holds the one copy of the sleep
state (in `kacey_kv`) and runs a 30 s tick. `sleep.js` is the pure state machine
it drives (awake → winding_down → asleep). `lightsd.js` reads lightsd's `/ws`,
polling `/api/status` when that is down, and `screen.js` turns the kiosk panel
off. (`monitor.js` holds it lit through `screen.hold()` while the panel is the
PC's second monitor: Moonlight runs over the kiosk then, so the page sees no
input.) The two pure modules are what `test/sleep.mjs` and `test/lightsd-diff.mjs`
cover. `server.js` starts `night.js` after it listens, and feeds it every
`user_message` and `interaction` frame.

The rules are the other half so far. `rules.js` is the pure engine: the zod
schema, keyword matching, timing and `previewRules()`, which the night run, the
`rule_preview` tool and the rules editor all share. `nightstore.js` stores the
rulesets and rules, and reads klaus_memory's calendar read-only.
`calendar-days.js` holds the day model above, moved out of `server.js`
unchanged so the calendar view and the rules agree about which day an event is
on. The task section gained server-owned generation columns and a revision:
`writeTasks()` carries the columns over, suppresses a deleted generated task,
and refuses a stale list with a 409, which `store.js` answers by re-applying
its pending edits to the fresh list.

`dream.js` is the night run itself. It claims the target date in
`kacey_dream_run` (the primary key is the idempotence), then collects, turns
the rules into tasks in their own transaction, asks a headless `query()` with
read-only memory tools for proposals and overlap verdicts, writes the brief and
stores a report. The model is reached through an injected runner, so
`test/dream.mjs` runs a whole night with a scripted one. `nightplan.js` is its
pure half. `night.js`'s tick starts runs (sleep, fallback, catch-up, the one
automatic retry) and expires proposals.

`morning.js` is morning mode: at the sunrise peak it checks the lid, lights the
panel and broadcasts `morning`, which the kiosk page (`?kiosk=1`) plays and
acknowledges. Five minutes before, it rewrites the brief if the day changed. It
keeps the fixed checklist and its history. Its decisions are in
`morningplan.js`. In the browser, `net/nightapi.js` holds the night's data, and
the views `morning.js`, `proposals.js`, `rules.js` and the Brief's timeline draw
it. `views/lineplayer.js` is the line-by-line reader the Brief and the morning
share.

In short: lightsd's sleep button starts a wind-down, and an hour with no
interaction means asleep. Kacey then plans the next day once per logical date.
Deterministic rules turn the calendar and routine into tasks, and a read-only
reasoning pass proposes what the rules missed and writes the brief. At the
sunrise lamp's brightest point she reads the brief on the bedside kiosk and
shows a fixed morning checklist. It is **not** klaus_memory's consolidation
`dream_run`, which it neither calls nor changes. It does change two things
described above: the tasks section gains generated rows and optimistic
concurrency, and new server modules join `server.js`.

### Improving the app from the chat

[selfupdate.js](selfupdate.js) owns one job at a time, kept in kv `upgrade.job` and
broadcast as `upgrade` frames. Kacey only *asks* (`app_upgrade_request` in
app-tools.js); she never touches code. The work happens elsewhere:

```
 confirm / questions ──start──► drafting ──► review ◄──refine── refining
   (popup, nothing yet)          │  git worktree      │  ▲
                                 │  kaceyFeature/x    │  └─ each prompt = a commit
                                 │  agent + commit    │
                                 │  preview :8092     ├──approve──► finalizing ──► ready ──switch──► merge + restart
                                 └────────────────────┴──discard──► (branch deleted or kept)
```

Three boundaries keep the running app safe until the owner switches: the coding
agent's file tools are confined to the worktree by `canUseTool` and its shell to
checks and tests; the preview is a separate process with `KACEY_PREVIEW=1` (a
database copy, no night routine, no screen, lights, music or Google writes); and
the only write to this checkout is the merge in `switchNow()`. The page reaches the
preview through Kacey at `/preview/` (`previewHttp` / `previewUpgrade`), never on its
port, so it works over https and from a phone. A restart mid-step
loses the step, never the branch (`initSelfUpdate` falls back to `review`).

## Invariants

Break one of these and something will go wrong in a way that is hard to trace
back. They are listed here because no single file can enforce them.

1. **`delta` is assistant speech, verbatim, and nothing else.** The browser speaks
   it. A status line leaking in gets read out loud.
2. **Server text reaches the DOM through `textContent` only.** A reply is
   untrusted input; there is no case where Kacey needs to emit markup.
3. **The log mirrors what the model saw.** Anything the browser handled by itself
   — a spoken command, a wake word — must not appear in the transcript.
4. **At most one listener holds the microphone.** Add a fourth and it goes through
   `superviseWake`, not around it.
5. **Unknown frame types are ignored, not fatal.** A newer server must not be able
   to break an older page.
6. **Nothing assigns the orb.** Change `state`, call `syncOrb()`.
7. **Every failure path ends the orb somewhere.** The engines that silently drop
   their end events are why every finish path in `tts.js` is guarded.
8. **All preferences have a usable default.** Reading localStorage throws in
   private mode; that must not be a broken app.
9. **No build step.** No bundler, no transpiler, no generated file in `public/`.
10. **A plugin touches only what is its own.** Its tables (`p_<id>_*`), its files
    (`data/plugins/<id>/`), its DOM; another plugin only through services and
    events. The host refuses undeclared registrations; keep the manifest the truth.
11. **klaus.db is klaus_memory's.** Kacey 2 never writes it; the import reads it.
12. **Nothing is served past the gate.** `auth.gate` is the first middleware and
    `auth.gateUpgrade` the first line of the upgrade handler. A new open path (the
    sign-in page's own files) is added in `core/auth.js` by name, never by a pattern.
13. **Plugins change without a restart.** Anything that registers through `ctx` is
    released on stop; anything a plugin owns outside `ctx` (a socket, a child
    process) goes in `ctx.onStop`.

## Adding things

**A new feature.** Almost always a **plugin**: copy the shape of a small one
(`plugins/weather`, `plugins/timers`), declare everything in its manifest, write
`server/index.js` against `ctx` and `client/index.js` against `k`, add tests under
its `test/`, and turn it on in Pluginy — no restart. The contract is
[SKELETON-API.md](docs/redesign/SKELETON-API.md). Touch `core/` only for something
every plugin needs; then document it there as a "v2.0 addition".

**A new core setting.** `core/settings.js` (`CORE_SETTINGS` + `checkCoreSetting`),
a row on Nastavení (`views/settings.js`), and SKELETON-API §4.12.

**A new UI panel.** A module in `ui/`, its own element lookups inside it, and one
exported `initX()` called from `app.js`. If it needs an Escape handler, register it
in capture phase and mind the ordering — `initVoiceWake()` runs before
`initTheme()` so that with both sheets open, Escape closes the inner one first.

**A new server frame.** Add a `case` to the switch in `net/protocol.js` and a row
to the wire-protocol table in the README. Existing pages ignore it until they are
reloaded, which is the point of invariant 5.

**A new persisted preference.** Its key goes in `core/state.js` next to the other
`kacey.*` keys. The read goes in `app.js`, or in the owning module's own
`restoreXPref()` if the module is the only thing that cares (`wake.js` does this).

**A new speech engine.** `voice/tts.js` already branches on `state.voice`. Add the
branch, keep the finish-path guards, and offer it through
`ui/voice-picker.js` — including what the picker says when the engine is missing.

**A new spoken command.** The phrase goes in `closing.js` (with a test in
`test/closing.mjs`, including at least one MUST_NOT case that contains the words
inside a genuine request); what it does goes in `voice/commands.js`, composed from
`silenceReply()` and `endListening()` rather than written out again. A new family
also needs a branch in `barge.js` if it is meant to be heard over her voice, and
in `protocol.js` for the typed path. The matcher is deliberately narrow — read the
comment at the top of `closing.js` before widening it.

**Anything that needs a fourth listener on the microphone.** Reconsider. If it is
genuinely necessary, it gets a `shouldRun()` predicate and a branch in
`superviseWake`, like the three that already exist.

## Verifying a change

No browser needed:

```bash
npm test                               # every core and plugin test (core/test/run-all.mjs)
node core/test/run-all.mjs voice       # only those whose path contains "voice"
```

Each file runs in its own node process with a scrubbed environment and temporary
`KACEY_DB` / `KLAUS_DB`, so nothing touches the real databases.

In a browser, `?mock=1` replays the full frame sequence with no backend, no API
key and no memory database:

| URL                        | What it gives you                              |
| -------------------------- | ---------------------------------------------- |
| `?mock=1`                  | A working UI, scripted replies                 |
| `?mock=1&say=<text>`       | Auto-submits one turn on connect               |
| `?theme=day` / `evening`    | Override the look for this load only           |
| `?openSettings=1`          | Open the dial on load                          |

Type `/error`, `/offline` or `/long` in mock mode to exercise those branches.

From the console, `window.kacey` and `window.kaceyWake` reach the paths that need
a microphone and the right room:

```js
kacey.state                  // the live state bag
kacey.orb()                  // current orb state
kacey.send('ahoj')           // as if typed
kacey.inject({ type: 'done' })  // as if the server sent it
kacey.barge()                // barge-in listener status
kaceyWake.status()           // both detectors, every flag
kaceyWake.feed('káčé')       // trigger the transcript path with no mic
kaceyWake.fireVoice()        // trigger the voice path with no mic
```
