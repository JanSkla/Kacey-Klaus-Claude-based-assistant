# Kacey 1.0.24 -> Kacey 2 on kaceybody

Written 2026-12-22. **Nothing here has been run on kaceybody yet.** Each phase needs the owner's go.

The owner has no physical access to the machine. So: no reboot, no power-off, no package upgrade, and
nothing that touches the network, SSH, Tailscale, lightsd, the kiosk or drivers. Only the Kacey
checkout, `/var/lib/kacey` and `kacey.service` change. SSH and Tailscale do not depend on Kacey: if
Kacey fails to start, the machine stays reachable and the way back below works over SSH.

## What was found (read-only, 2026-12-22)

| | |
|---|---|
| Checkout | `~/Kacey/Kacey-Klaus-Claude-based-assistant`, `master` at 4f20fc7 (KC 1.0.24), 3 commits never pushed. They are merged into this branch, so the host can fast-forward |
| Service | `kacey.service`, system unit, `Restart=always`; a restart needs the owner's sudo password |
| Node | v22.22.1 (this branch was tested on v24.15.0 only) |
| Data | `/var/lib/kacey/klaus.db`, 31 MB, 24,863 notifications; `data/` about 21 MB; 57 GB free |
| `/etc/kacey.env` | needs no edit. `KACEY_PERSONA_PATH` names Kacey 1's file, which is gone: Kacey 2 warns and uses `persona/core.md` |
| npm packages | same as Kacey 1, no `npm ci` |

Kacey 2 creates `/var/lib/kacey/kacey.db` and imports Kacey 1's data at its **first** start. It never
writes Kacey 1's `kacey_*` tables, which is what makes the way back possible.

## Rehearsed here (Windows, Node 24, copied and generated data)

- 1.0.24 -> 2.0.4 on 25,003 notifications: started in 1.6 s, 18 of 18 plugins, `kacey_*` tables unchanged.
- Back to 1.0.24 on the same database: every answer as before, apart from free disk space.
- `tools/migration-check.mjs` on a database with rows in every Kacey 1 table: all found.

## Phase 1 — check on kaceybody, Kacey 1 keeps running

1. Push this branch to GitHub (the branch, not `master`).
2. On the host, a second folder beside the live one:

   ```
   cd ~/Kacey/Kacey-Klaus-Claude-based-assistant
   git fetch origin
   git worktree add --detach ~/Kacey/kacey2-check origin/claude/kacey-architecture-redesign-67bb78
   ln -s "$PWD/node_modules" ~/Kacey/kacey2-check/node_modules
   cd ~/Kacey/kacey2-check
   nice -n 19 npm test
   nice -n 19 node --no-warnings tools/migration-check.mjs /var/lib/kacey/klaus.db
   ```

   The second command works on a temporary copy, on 127.0.0.1, cut off from lights, music, voice and the model.
3. **Go on only if** all tests pass and the check ends with `Všechno je na místě.`
4. `rm ~/Kacey/kacey2-check/node_modules` (the link), then `git worktree remove ~/Kacey/kacey2-check` from the live checkout.

## Phase 2 — backup

Between 11:00 and 20:00, so that neither the night run nor the morning brief is cut.

```
cd ~/Kacey/Kacey-Klaus-Claude-based-assistant
git status --short          # only the three vits_*.wav
git branch kacey1 master    # the way back
node --no-warnings -e "new (require('node:sqlite').DatabaseSync)('/var/lib/kacey/klaus.db').exec(\"VACUUM INTO '/var/lib/kacey/klaus.db.bak-before-kacey2'\")"
cp -a data ~/Kacey/data-before-kacey2
ls -la /var/lib/kacey ~/Kacey/data-before-kacey2
```

Check: the backup is about 31 MB, and `/var/lib/kacey/kacey.db` does not exist yet.

## Phase 3 — switch (about a minute without Kacey)

```
git merge --ff-only origin/claude/kacey-architecture-redesign-67bb78
```

The owner, right after it (the pages are served from disk, so old server and new pages must not stay together):

```
sudo systemctl restart kacey.service
```

Checks:

```
curl -s http://127.0.0.1:8082/api/health       # "version":"2.0.4"
curl -s http://127.0.0.1:8082/api/plugins | grep -o '"status":"[a-z]*"' | sort | uniq -c     # 18 running
journalctl -u kacey.service -n 80 --no-pager    # "převzato" lines, no "selhal"
```

Then reload every open Kacey page (phone app, PC, bedside screen) and try, in this order: a chat
message, tasks and Deník, the calendar and its sync, "KC" and a spoken answer, lights, the player, a
notification from the phone, a timer. The restart button on the Pluginy page needs no password; systemd starts Kacey again.

**Go back if** Kacey does not answer within two minutes, a plugin is not running, or data is missing.

## The way back (over SSH, about a minute)

```
cd ~/Kacey/Kacey-Klaus-Claude-based-assistant
git switch kacey1
sudo systemctl restart kacey.service            # the owner
curl -s http://127.0.0.1:8082/api/health        # "version":"1.0.24"
mkdir -p /var/lib/kacey/kacey2-tried && mv /var/lib/kacey/kacey.db* /var/lib/kacey/kacey2-tried/
```

- Tasks, journal entries, notifications and settings made in Kacey 2 stay in the set-aside `kacey.db`;
  Kacey 1 does not see them. Memories and calendar events live in `klaus.db` and stay.
- The `mv` matters: the import runs once per `kacey.db`, so a later attempt needs a fresh one.
- The backup of `klaus.db` is only for a damaged file; the normal way back does not need it.

## Phase 4 — after a few good days

- `git push origin master` from the host or here, so GitHub's `master` is Kacey 2.
- The first night: the next morning, check the brief and the night run on the Ranní brief screen.
- Later, the owner's call: drop the `kacey_*` tables, the backups and the `kacey1` branch.
- Android: a new build with `Watch.kt` is needed only if the phone does not already run 1.0.24's app.

## Known limits

- Never tried with Kacey 2 on the real host: microphone and voice, lights, player, memory server, calendar sync.
- A plugin runs inside Kacey's process: an endless loop in one stops Kacey until `kacey.service` is restarted.
