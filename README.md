# Kacey — backend

Voice-first personal assistant. The browser captures speech and speaks the reply;
this server runs the Claude Agent SDK and gives Claude access to the `klaus_memory`
MCP server, so Kacey remembers things between conversations.

```
Browser (voice + text UI)  ->  this server (Node)  ->  Claude Agent SDK  ->  klaus_memory MCP
   public/app.js + js/            server.js            @anthropic-ai/...      python -m klaus_memory
```

## Run it

```sh
npm install
claude mcp add klaus-memory -- python -m klaus_memory --db D:/code/hobby/lukas/Klaus/Kacey-mvp/klaus.db --calendars D:/code/hobby/lukas/Klaus/Kacey-mvp/calendars.json mcp
npm start
```

Then open <http://localhost:8082>.

Authentication comes from the Claude CLI — run `claude` once in a terminal and log
in. No `ANTHROPIC_API_KEY` is needed if you are logged in. If Claude is not
authenticated, Kacey says so in the UI instead of failing silently.

Run the tests (no browser needed — they cover the wake-word DSP, the wake
pipeline, the spoken-command matcher, and the night routine's sleep state
machine and lightsd reading):

```sh
npm test
```

Check it is alive:

```sh
curl http://localhost:8082/api/health
# {"ok":true,"version":"1.0.0","model":"claude-opus-5-5","effort":"low","mcpServers":["klaus-memory"]}
```

## The XTTS voices (optional)

Without this, the voice picker offers only the browser engine — which is the
designed fallback, not a failure. The neural voices need a separate Python
environment, because Coqui TTS pins versions that have no business near
anything else.

One-time setup. **Python 3.11**, not 3.13+: Coqui TTS does not support them.
The venv path is hardcoded in `package.json`, so the name matters.

```sh
py -3.11 -m venv .venv-xtts
.venv-xtts\Scripts\python.exe -m pip install torch torchaudio --index-url https://download.pytorch.org/whl/cu121
.venv-xtts\Scripts\python.exe -m pip install coqui-tts "transformers<5"
```

Three things in there are not optional and each fails in its own way:

- **CUDA wheels first.** Install `coqui-tts` before torch and pip resolves the
  CPU-only build, which is slower than real time — the difference between
  continuous speech and audible gaps.
- **`torchaudio` explicitly.** `coqui-tts` imports it but does not depend on it,
  so the venv installs clean and then dies with `ModuleNotFoundError` on the
  first import.
- **`transformers<5`.** XTTS imports `isin_mps_friendly`, which 5.x removed. The
  symptom is an `ImportError` deep inside the Tortoise layers, not a version
  complaint.

Then download the model (~1.8 GB) and audition a few speakers into
`voicelab/samples/`:

```sh
.venv-xtts\Scripts\python.exe voicelab/xtts_fetch.py "Nova Hogarth" "Tammie Ema"
```

With no arguments it renders the first six of the 58 studio speakers. Note that
this script runs on the **CPU** — ~20 s a sentence is expected here and says
nothing about the server, which uses the GPU when there is one.

Start the voice server (leave it running; it holds the model in memory):

```sh
npm run xtts
```

Wait for `[xtts] ready` and then `[xtts] warmed up` — it burns the expensive
first inference at startup so a real request never pays it. Confirm the GPU was
picked up, and which speakers exist:

```sh
curl http://127.0.0.1:8790/health
```

Restart Kacey and the picker gains the voices from `VOICES` in `config.js`.
Those five names are an allow-list: `/api/tts` rejects anything else, and XTTS
matches speaker names exactly, so `Ana` / `Anna` and `Lidiya` / `Lidia` are the
difference between a voice and a 500.

XTTS-v2 is **CPML — non-commercial only**, and only the built-in studio speakers
are used. Cloning a real person's voice would need that person's consent.

## Files

| Path                 | What it is                                                    |
| -------------------- | ------------------------------------------------------------- |
| `server.js`          | The backend: HTTP, WebSocket, SDK session, MCP                 |
| `notifications.js`   | The phone's relayed notifications: storage, threads, summaries |
| `config.js`          | Every knob, the MCP launch command and the tool allow-list      |
| `persona/kacey.md`   | Kacey's system prompt — edit and restart, no code change      |
| `.env.example`       | Every configuration knob with explanation                     |
| `public/index.html`  | The markup, and the only place scripts are loaded             |
| `public/app.js`      | Frontend entry point — boot and wiring, nothing else          |
| `public/js/`         | The frontend proper: `core/` `ui/` `voice/` `net/` (below)      |
| `public/styles.css`  | All of the styling; one hue drives the whole palette          |
| `test/`              | Node tests for the pieces that can be tested without a browser |
| `ARCHITECTURE.md`    | How it all fits together, and the invariants that hold          |

### Frontend layout

`public/app.js` is a native ES module — `<script type="module">`, no build step, no
dependencies. It restores preferences, subscribes the orb's followers, wires the
DOM and starts the transport, in that order. Everything else is in `public/js/`,
grouped by what a module talks to:

```
public/js/
  core/    state i18n dom bus              imports nothing outside itself
  ui/      orb log telemetry labels        the DOM: what is on screen
           theme voice-picker calendar
  voice/   sentences chime tts             the microphone and the speakers,
           recognition commands barge      and who is allowed to hold them
           wake wake-panel
  net/     transport-socket                the wire: two transports and the
           transport-mock protocol         pipeline they both feed
  debug.js                                 reaches across all four, on purpose
```

Three files stay **classic scripts** at the root of `public/` rather than modules:
`wake-voice.js` and `closing.js`, because the Node tests load them by evaluating
the source, and `wake-worklet.js`, which the browser fetches by relative URL at
runtime. Classic scripts run before deferred module scripts, so the globals they
define exist by the time `app.js` boots.

**[ARCHITECTURE.md](ARCHITECTURE.md) is the full account**: a module-by-module
table, how a turn flows end to end, the microphone arbitration, the two deliberate
import cycles, the invariants, and where to put new code.

## Configuration

All environment variables, all with working defaults — see `.env.example`.

| Variable                  | Default                                | Notes                                     |
| ------------------------- | -------------------------------------- | ----------------------------------------- |
| `PORT`                    | `8082`                                 |                                           |
| `HOST`                    | `127.0.0.1`                            | Interface to bind; see the note below     |

> **`HOST` and the microphone.** Whatever `HOST` says, Kacey also listens on
> `127.0.0.1`, so the bedside kiosk can open `http://localhost:8082` (a secure
> origin for the microphone) and local tools work. Kacey listens on loopback by default: the
> server hands out a logged-in Claude session, so it must not turn up on a
> network by accident. Point `HOST` at a Tailscale address to reach it as
> `kaceybody:8082` from the tailnet, or `0.0.0.0` for every interface.
>
> A browser only grants the microphone on a *secure* origin — https, or
> localhost. Over plain http at a hostname the browser refuses speech
> recognition and Kacey says so. To use voice from a phone, put TLS in front:
> `tailscale serve --bg 8082` gives a real certificate on the tailnet.
>
> **On the phone.** Over that https address the page installs as an app
> (Chrome → Add to home screen) and becomes a share target: share a screenshot
> to Kacey and it lands in the composer. The Android app in
> [android/](android/README.md) adds a floating bubble over every app, with the
> same sharing.
| `KACEY_MODEL`             | `claude-opus-5-5`                      |                                           |
| `KACEY_EFFORT`            | `low`                                  | low · medium · high · xhigh · max         |
| `KACEY_DREAM_EFFORT`      | = `KACEY_EFFORT`                       | The night run's reasoning pass and brief only |
| `KACEY_STT_URL`           | `http://127.0.0.1:8791`                | Whisper sidecar (`voicelab/stt_server.py`) for browsers without Web Speech recognition |
| `KACEY_BRIEF_AUDIO_DIR`   | `./data/brief-audio`                   | The morning brief rendered to audio at night, one WAV per line |
| `KACEY_NOWPLAYING_URL`    | `http://127.0.0.1:8081`                | nowplayingd (the music visual; host service of the music plugin): ducking goes through its `/api/volume` |
| `KACEY_DUCK_PERCENT`      | `20`                                   | Music volume while Kacey listens — imported once into the music plugin's setting `duckPercent` |
| `KACEY_NOTIFY_KEEP_DAYS`  | `30`                                   | How long the phone's relayed notifications are kept ([notifications.js](notifications.js)) |
| `KACEY_PERSONA_PATH`      | `./persona/kacey.md`                   | Missing file → built-in default + warning |
| `PYTHON_BIN`              | `python`                               | Launches the MCP server                   |
| `KLAUS_DB`                | `<PYTHONPATH>\klaus.db`                | Passed as `--db`                          |
| `KLAUS_MEMORY_PYTHONPATH` | `..\Klaus\Kacey-mvp`                   | Directory *containing* `klaus_memory`     |
| `KLAUS_CALENDARS`         | `<PYTHONPATH>\calendars.json`          | Passed as `--calendars` when present      |
| `KLAUS_ENV_FILE`          | `<PYTHONPATH>\.env`                    | Passed as `--env`; OAuth credentials      |
| `LIGHTSD_URL`             | `http://127.0.0.1:8080`                | lightsd, read for the sleep button ([docs/DREAM.md](docs/DREAM.md)) |
| `KACEY_DISPLAY`           | `:0`                                   | The kiosk's X display, for `xset dpms`    |
| `KACEY_XAUTHORITY`        | `~/.Xauthority`                        | Its cookie; GDM may use `/run/user/<uid>/gdm/Xauthority` |
| `KACEY_MONITOR_HOST`      | *(empty: switch not set up)*           | The PC the bedside screen extends as a second monitor ([monitor.js](monitor.js)), as Moonlight knows it |
| `KACEY_MONITOR_APP`       | `Virtual Display`                      | The Apollo app to open on it (`Desktop` shows the PC's existing screens instead) |
| `KACEY_MONITOR_CMD`       | `moonlight`                            | e.g. `flatpak run com.moonlight_stream.Moonlight` |
| `KACEY_MONITOR_ARGS`      | `--display-mode fullscreen --audio-on-host --resolution 1920x1080` | After `stream <host> <app>`; audio stays on the PC |
| `KACEY_WAYLAND_DISPLAY`   | `wayland-0`                            | The kiosk compositor's (cage) socket      |
| `KACEY_RUNTIME_DIR`       | `/run/user/<Kacey's uid>`              | Where that socket lives                   |
| `KACEY_SELFUPDATE`        | *(on)*                                 | `off` removes improving the app from the chat ([selfupdate.js](selfupdate.js)) |
| `KACEY_UPGRADE_DIR`       | `../kacey-upgrades`                    | Where `kaceyFeature/*` branches are checked out (git worktrees) while worked on |
| `KACEY_PREVIEW_PORT`      | `PORT + 10` (8092)                     | The branch's live preview; the page reaches it through Kacey at `/preview/` |
| `KACEY_UPGRADE_MODEL`     | = `KACEY_MODEL`                        | The coding agent that writes the feature  |
| `KACEY_UPGRADE_EFFORT`    | `high`                                 | Its effort                                |
| `KACEY_RESTART_CMD`       | *(empty)*                              | How "Přepnout teď" restarts Kacey. Empty: exit and let systemd start the new code when the unit has `Restart=always`/`on-failure`, else say to restart by hand |
| `KACEY_UNIT`              | `kacey`                                | The systemd unit whose `Restart=` that reads |

### Improving the app from the chat

"Přidej novou funkci do úkolů…" — Kacey calls `app_upgrade_request` and the page
opens a popup: the brief to confirm, or up to three questions first. Confirmed,
[selfupdate.js](selfupdate.js) checks out a `kaceyFeature/<slug>` branch as a git
worktree in `KACEY_UPGRADE_DIR` and runs a Claude Code agent there (file tools
confined to that folder, shell limited to checks and tests). The host commits the
draft and starts it as a second Kacey on `KACEY_PREVIEW_PORT` (`KACEY_PREVIEW=1`: a
copy of the database, no night routine, no screen, no music, no Google writes), and
the page shows both versions side by side (`#upgrade`; a toggle on a phone). Every
prompt from "Upravit promptem" is a new revision on the same branch. "Schválit a
dokončit" sends the agent back to finish it for production; the host bumps the
last number of the version (KC 1.0.1 → 1.0.2) and runs `npm test`. "Přepnout teď" merges the branch into this
checkout and restarts. Nothing in the running checkout changes before that.

For the one-tap switch on kaceybody, give the unit a restart policy once:
`sudo systemctl edit kacey` → `[Service]` / `Restart=on-failure`. The comparison's
right pane loads the preview through Kacey herself at `/preview/` (selfupdate.js
`previewHttp`, plus `/preview/ws`), so it works behind an https front (tailscale serve)
and on a phone; the preview's port is only ever reached on loopback.

`klaus_memory` is pure standard library (sqlite3/json/urllib) — there is nothing to
`pip install`.

> **Without `--calendars` there is no calendar.** `klaus_memory` then falls back to
> a single in-memory source named `local`. Reads keep working, because they come
> from the mirror table in SQLite, so the failure stays invisible until a *write*:
> every stored event says `osobní`, `práce` or `rodina`, none of which the session
> knows, and the delete fails with `neznámý kalendářní zdroj 'osobní'`. `--env` is
> explicit for a related reason — `.env` is searched from the working directory
> *upwards*, and the server spawns Python from this repo, so the memory tree's
> `.env` sits on a sibling branch and is never reached. Both flags are passed only
> when the file actually exists: pointing `--calendars` at nothing is a hard startup
> failure, which would take the whole assistant down rather than just the calendar.

> **The `--db` flag always wins.** Inside `klaus_memory`, `--db` overrides the
> `KLAUS_DB` environment variable and defaults to `klaus-memory.db`. The server
> therefore always passes `--db` explicitly. Point it at the wrong path and you get
> a brand-new empty database instead of an error.

`klaus_memory` prints warnings to stderr on startup (for example about a missing
`OPENROUTER_API_KEY`). That is normal. They are logged, not treated as failures.

## Tool permissions

Kacey runs with **almost no built-in tools** — no shell, no file read or write.
The one exception is read-only web access in the chat: `WebSearch` and
`WebFetch` (`WEB_TOOLS` in `config.js`), for public facts such as a doctor's
office hours. Besides those she gets an explicit allow-list of `klaus_memory`
tools and her own app tools.

The allow-list is the `MEMORY_TOOLS` array in `config.js`, with a
comment explaining how to widen it and why certain tools are left out. Three layers
enforce it:

1. `tools: [...WEB_TOOLS]` — every other built-in tool is removed from the
   model's context (the night run, the brief and the gallery keep `tools: []`).
2. `allowedTools: [...]` — only the allow-listed memory tools run, and they run
   without a confirmation prompt.
3. `permissionMode: 'dontAsk'` — anything not pre-approved is denied rather than
   prompted for. This is what stops a voice turn hanging forever on a confirmation
   dialog nobody can see.

Deliberately **not** allowed even though the memory server offers them:
`calendar_create` and `calendar_sync` (they write to a real external calendar, and a
misheard sentence should not create real events), and the maintenance jobs
`memory_replay`, `memory_reembed`, `memory_rebuild_indexes`, `dream_run`,
`dream_catchup`.

## Wire protocol

WebSocket at `/ws`, one JSON object per frame.

Client → server:

```jsonc
{ "type": "user_message", "text": "..." }
{ "type": "interrupt" }
{ "type": "interaction", "kind": "pointer" }        // pointer | key | touch | wake; throttled, only if ready.features has "night"
{ "type": "speaking", "on": true }                  // TTS started / stopped: keeps the bedside panel lit
{ "type": "presence" }                              // the mouse moved over the page: wakes the panel; not an interaction
{ "type": "visibility", "state": "hidden" }         // logged: does the kiosk page go hidden with the panel off?
{ "type": "morning_ack", "logical_date": "…" }      // the kiosk started playing the morning brief
```

Server → client:

```jsonc
{ "type": "ready",   "model": "claude-opus-5-5", "mcpServers": ["klaus-memory"], "features": ["night"] }
{ "type": "session", "sessionId": "..." }
{ "type": "thinking" }
{ "type": "delta",   "text": "..." }              // assistant speech, verbatim
{ "type": "tool",    "name": "memory_search", "phase": "start" }
{ "type": "web",     "tool": "search", "ok": true, "query": "…", "sources": [{ "title": "…", "url": "https://…" }] }   // a web lookup; "fetch": one page, ok = it opened
{ "type": "done" }
{ "type": "error",   "message": "..." }
{ "type": "night_state", "sleep": { "state": "winding_down", "since": "…", "until": "…" },
  "screen": { … }, "lightsd": { "mode": "ws", … }, "run": { "last": …, "next": … }, "morning": { … } }   // on connect and on every change
{ "type": "morning", "logical_date": "…", "lines": ["…"], "checklist": [ … ], "peak_at": "…", "manual": false }   // the sunrise peaked: open the morning
{ "type": "notifications", "fresh": [{ "id": "nt_…", "package": "com.instagram.android", "app": "Instagram", "kind": "message",
  "conversation": "…", "sender": "…", "posted_at": "…", "sensitive": false }], "removed": 0, "unread": { "all": 3, "dm": 1 } }   // the phone relayed something, or something was read
{ "type": "upgrade", "enabled": true, "job": { "stage": "review", "title": "…", "branch": "kaceyFeature/…", "steps": [ … ], "cur": 2,
  "revs": [{ "n": 1, "summary": "…" }], "viewRev": 1, "preview": { "port": 8092, "ready": true }, … }, "last": null }   // improving the app: on connect and on every change
```

The socket takes two query parameters: `/ws?embed=1` is a copy of the page framed
in the comparison (its Claude session starts only on a first message, and it sends
no presence or voice frames), `/ws?resume=<session id>` picks up a conversation from
the history.

`features` lists the optional client frames the server understands. The server
answers an unknown client frame with `error`, so the page sends `interaction`
only when `features` includes `"night"`. The night routine itself, and why an
interaction matters, is in [docs/DREAM.md](docs/DREAM.md).

`delta` carries assistant **text only**. Thinking blocks, tool-call JSON, status
events and model errors never reach it — the browser speaks `delta` aloud, so
anything else leaking in would be read out. Model and authentication errors are
converted into `error` frames instead.

The conversation is continuous for the life of the connection: one `query()` call
runs in streaming-input mode and user turns are pushed into it, so Claude remembers
earlier turns without any history replay. `interrupt` aborts the in-flight turn and
leaves the session usable for the next message.

HTTP:

- `GET /` → `public/index.html` (static file server over `public/`)
- `GET /api/health` → `{ "ok": true, "model": "...", "mcpServers": [...] }`
- `GET /api/night` → the same snapshot as the `night_state` frame
- `GET /api/rules` · `PUT /api/rules/sets/:id|new` · `DELETE /api/rules/sets/:id` ·
  `PUT /api/rules/:id|new` · `DELETE /api/rules/:id` · `POST /api/rules/preview`
  → the night routine's rules ([docs/DREAM.md §8](docs/DREAM.md#8-rules))
- `GET /api/routine/days?from=YYYY-MM-DD&to=` → each date's routine (≤62): `kind` live | cemented | unrecorded, its blocks with their state
  (template, cancelled, moved_out, added, moved_in), stale overrides · `POST /api/routine/alter { op: cancel|cancel_range|add|move|reset|remove|keep_overlap, … }`
  → changes the routine for concrete dates, never the default week ([routine-days.js](routine-days.js)); a cemented day answers **409** (only
  Kacey's `app_routine_alter` may amend it). `/api/calendar` carries the month's cemented days as `routine: { since, days }`
- `POST /api/night/run { date?, force?, wait? }` → a night run by hand, for testing
  (`npm run night:run`, `-- --force` to redo a done day). Not a tool: the persona never gets it.
- `GET /api/night/runs` → recent runs with their reports
- `GET /api/proposals?status=pending` · `POST /api/proposals/:id { action: accept|edit|reject, label?, due_at? }`
- `GET /api/proposals/offers` → kinds accepted 3× with a rule draft · `POST /api/proposals/offers/:kind/close { reason: declined|ruled }`
- `GET /api/morning` · `POST /api/morning/tick { key, done }` · `POST /api/morning/start` (by hand) · `POST /api/morning/idle`
- `POST /api/stt?lang=cs` (WAV body) → `{ text }`, via the Whisper sidecar · `GET /api/stt/health`
- `GET /api/brief/audio/:date/:n` → line `n` of the morning brief, rendered at night
- `GET /api/screen/lock` → `{ lock }` · `POST /api/screen/lock { on }` → hold the bedside screen on with no idle timeout (the header's lock button), or release it. `/api/screen/keep` is the same lock under its old name, for nowplayingd's corner widget
- `POST /api/screen/vinyl { on }` (plugins/music) → the vinyl visual is on the whole screen: the panel stays lit while it is up. Said again every 30 s; the hold expires 90 s after the last one, so a page that goes away stops holding
- `GET /api/next` → the next timed event or task (`label` e.g. `zítra 07:30 · Běh`) · `GET /api/voice` → `{ available, listening, transcript, next }` · `GET /api/voice/events` → the same as a server-sent event stream · `POST /api/wake` → asks the kiosk page to listen (409 when none can) · `POST /api/voice/stop`. For nowplayingd's corner widget ([voicebridge.js](voicebridge.js)); these few answer CORS for loopback, `kaceybody` and the tailnet
- `GET /api/night/cycle` → the night's timeline · `POST /api/night/sunrise { minutes }` → moves lightsd's "morning" routine
- `POST /api/notify { device?, items: [{ key, package, app, channel, category, posted_at, title, text, sub_text, conversation, sender, group, message, secret }], removed: [{ key, reason, at }] }`
  → the Android app's notification relay ([notifications.js](notifications.js)); re-sends are dropped by `dedupe_key`
- `GET /api/notifications?package&kind=message|notification&unread=1&since&before&limit` · `GET /api/notifications/apps` (per app: total, unread, last)
- `GET /api/notifications/threads?package=` (default Instagram) · `GET /api/notifications/thread?conversation=&package=` → a DM thread, oldest first
- `POST /api/notifications/read { ids? | package, conversation? | all: true }` · `POST /api/notifications/summary { scope: all|dm, force? }` → a model-written summary of what is unread, cached until that changes; sensitive rows never reach the model
- `GET /api/upgrade` → the same as the `upgrade` frame · `POST /api/upgrade/start { answers, note }` · `/cancel` · `/refine { text }` ·
  `/restore` · `/rev { n }` · `/approve` · `/discard { keep }` · `/switch` → improving the app ([selfupdate.js](selfupdate.js)); a step that does not fit the stage answers **409**
- `GET /preview/…` (and the socket `/preview/ws`) → the branch's preview, passed through to `KACEY_PREVIEW_PORT`; its HTML gets a `<base href="/preview/">` and a shim that keeps its `/api` and `/ws` calls under `/preview/`
- `GET /api/chat/sessions` → earlier conversations (title, count, `upgrade`) · `GET /api/chat/sessions/:id` → its transcript, user and Kacey text only
- `PUT /api/app/tasks` takes `{ value, base_rev }` and answers **409** when
  `base_rev` is stale (the night run added tasks since the page loaded)
- `PUT /api/voice/volume { percent }` → `{ ok, percent, by, at }`: Hlasitost Kacey, 0–100 on the 5 % grid
  (**400** otherwise); every page gets a `voice_volume` frame. `PUT /api/app/settings` keeps the stored volume

## Editing the persona

`persona/kacey.md` is loaded from disk at startup, so you can rewrite how Kacey
speaks without touching code. Restart the server to pick up changes. It is written
for a voice: short sentences, no markdown, no lists, mirrors the user's language
(Czech or English), and it is told to follow the memory server's own `instructions`
field — including calling `memory_entity_candidates` before `memory_remember`.
