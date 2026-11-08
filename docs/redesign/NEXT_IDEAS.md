# Next ideas

Ideas the owner wants later. Not part of the Kacey 2 plugin rebuild.

## ULTRA coding agent (host-level builds)

A second, opt-in coding agent that — unlike the strict plugin coding agent — may
alter the device Kacey runs on: install packages, edit systemd units, touch the
Python sidecars (XTTS, STT), lightsd, the kiosk session, or the Android app.

- Its own page in the app (not the plugin build card), with an explicit trigger.
- Needs a much stronger approval model than plugin builds: a plan the owner
  approves step by step, a dry-run, and a record of every host change.
- Must respect that Claude cannot `sudo` on kaceybody today; anything needing
  root is handed to the owner as a ready-to-run command.

## Voice timers: "KC, deset minut"

The timers screen promises a spoken command ("KC, deset minut") but it was never
wired: `voice/commands.js` has no timer hook and `startTimer` is only called from
the timers view. Wire it as a voice command contributed by the Timers plugin
(voice plugin exposes a "spoken command" extension point), or drop the promise.
