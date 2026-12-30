# Kacey 1.0.24 -> Kacey 2 on kaceybody

Written 2026-12-22. **Phases 1 to 3 are done: kaceybody runs KC 2.0.5 since 2026-12-23 00:09.**
Checked right after: 18 of 18 plugins, all 18 imported tables complete, 89 conversations, no errors in the log, lightsd
connected, a phone notification arrived. The owner tried it and confirmed it works. Still open: the first night run, phase 4.

The owner has no physical access to the machine. So: no reboot, no power-off, no package upgrade, and
nothing that touches the network, SSH, Tailscale, lightsd, the kiosk or drivers. Only the Kacey
checkout, `/var/lib/kacey` and `kacey.service` change. SSH and Tailscale do not depend on Kacey: if
Kacey fails to start, the machine stays reachable and the way back below works over SSH.

## What was found (read-only, 2026-12-22)

| | |
|---|---|
| Checkout | `~/Kacey/Kacey-Klaus-Claude-based-assistant`, `master` at 4f20fc7 (KC 1.0.24), 3 commits never pushed. They are merged into this branch, so the host can fast-forward |
| Service | `kacey.service`, system unit, `Restart=always`; a restart needs the owner's sudo password |
| Node | v22.22.1 (tested there in phase 1; developed on v24.15.0) |
| Data | `/var/lib/kacey/klaus.db`, 31 MB, 24,863 notifications; `data/` about 21 MB; 57 GB free |
| `/etc/kacey.env` | needs no edit. `KACEY_PERSONA_PATH` names Kacey 1's file, which is gone: Kacey 2 warns and uses `persona/core.md` |
| npm packages | same as Kacey 1, no `npm ci` |

Kacey 2 creates `/var/lib/kacey/kacey.db` and imports Kacey 1's data at its **first** start. It never
writes Kacey 1's `kacey_*` tables, which is what makes the way back possible.

## Rehearsed here (Windows, Node 24, copied and generated data)

- 1.0.24 -> 2.0.4 on 25,003 notifications: started in 1.6 s, 18 of 18 plugins, `kacey_*` tables unchanged.
- Back to 1.0.24 on the same database: every answer as before, apart from free disk space.
- `tools/migration-check.mjs` on a database with rows in every Kacey 1 table: all found.

## Phase 1 — check on kaceybody, Kacey 1 keeps running (done 2026-12-22, KC 2.0.5)

A second folder (`git worktree`) beside the live one, every command inside `bwrap`: no network, and the
disk read-only except that folder. This matters there: the real lightsd, nowplayingd and the screen are
on the ports and paths Kacey uses by default, so **never run `npm test` on kaceybody without it**.

- `npm test` on Node 22.22.1: 83 of 83. The first run failed 2, fixed in KC 2.0.5 (see CHANGELOG).
- `tools/migration-check.mjs` on a fresh copy of the real `klaus.db`: `Všechno je na místě.` All 18
  plugins, first start in about 5 s, 24,876 notifications, 103 tasks, 89 conversations.
- Not covered by it: `data/` (stored files, brief audio), voice, lights, player, memory server, calendar sync.
- Removed afterwards: the folder, the copy and the script. `kacey.service` was not restarted.

To repeat it (after more changes to this branch):

```
LIVE=~/Kacey/Kacey-Klaus-Claude-based-assistant; CHK=~/Kacey/kacey2-check
cd $LIVE && git fetch origin claude/kacey-architecture-redesign-67bb78 && git worktree add --detach $CHK FETCH_HEAD
ln -s $LIVE/node_modules $CHK/node_modules
node --no-warnings -e "new (require('node:sqlite').DatabaseSync)('/var/lib/kacey/klaus.db',{readOnly:true}).exec(\"VACUUM INTO '$CHK/real-copy.db'\")"
box() { nice -n 19 bwrap --die-with-parent --unshare-net --unshare-pid --ro-bind / / --dev /dev --proc /proc --tmpfs /tmp --tmpfs $HOME \
  --ro-bind $LIVE/node_modules $LIVE/node_modules --ro-bind $LIVE/.git $LIVE/.git --bind $CHK $CHK --chdir $CHK "$@"; }
box env KACEY_TEST_JOBS=3 npm test
box node --no-warnings tools/migration-check.mjs $CHK/real-copy.db
rm $CHK/real-copy.db $CHK/node_modules && git worktree remove $CHK
```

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
git fetch origin
git merge --ff-only origin/claude/kacey-architecture-redesign-67bb78
```

The owner, right after it (the pages are served from disk, so old server and new pages must not stay together):

```
sudo systemctl restart kacey.service
```

Checks:

```
curl -s http://127.0.0.1:8082/api/health       # "version":"2.0.5"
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

---

# The new look "Signál": KC 2.0.5 -> 2.0.17 on kaceybody

Prepared 2026-12-23. No new npm packages, no database migration; on the server only
`GET /api/place` was added (core/routes/settings.js), everything else is the page. Data stay
readable by 2.0.5, so the way back loses nothing. The first night on Kacey 2 (04:00, 23 Dec)
ran through with its brief.

**Done 2026-12-23 08:41.** Tried first on the host's Node 22 in the bwrap sandbox on a copy of the
data (18 plugins, 6 changed test files), then switched by the owner: 18 plugins running, log clean,
data as in the backup (only 26 notifications older than 30 days were purged, as always). The way-back
line was run before the switch, so the merge landed on `kacey-2.0.5`; put right at once: the host is on
the branch `kacey-signal` (2.0.17), `kacey-2.0.5` and `master` are 2.0.5. After going back, do not run
the line of step 2 again (it would move `kacey-2.0.5`); go forward with `git switch kacey-signal`
and a restart.

Do it after the morning screen is closed and not close to the night run.

**1. Preparation** (Claude, after the owner says so; Kacey keeps running). Here:

```
git push -u origin claude/kacey-signal-redesign
```

On kaceybody, in the app's folder:

```
git branch kacey-2.0.5                    # the way back
node --no-warnings -e "new (require('node:sqlite').DatabaseSync)('/var/lib/kacey/kacey.db').exec(\"VACUUM INTO '/var/lib/kacey/kacey.db.bak-before-signal'\")"
node --no-warnings -e "new (require('node:sqlite').DatabaseSync)('/var/lib/kacey/klaus.db').exec(\"VACUUM INTO '/var/lib/kacey/klaus.db.bak-before-signal'\")"
git fetch origin
git merge-base --is-ancestor HEAD origin/claude/kacey-signal-redesign && echo "can go forward"
```

**2. Switch** (the owner, from this PC, one line, about a minute without Kacey):

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && sudo -v && git merge --ff-only origin/claude/kacey-signal-redesign && sudo systemctl restart kacey.service"
```

**3. Check:** `/api/health` says 2.0.17, 18 plugins running, no errors in the log. Reload every open
page, the bedside screen too. Then: a chat message, "KC" and a spoken answer, lights, music with the
window Hraje, the calendar sync, the morning screen, and in the evening whether the look changes with
the sunset.

**The way back** (the owner, one line; the data stay):

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && sudo -v && git switch kacey-2.0.5 && sudo systemctl restart kacey.service"
```

**The phone** is separate: the installed app shows the new page at once; its own screens and icon
change after `android/app/build/outputs/apk/debug/app-debug.apk` (1.1) is installed over it.

## KC 2.0.18: the opening animation on every load

**Done 2026-12-23 08:55** by the owner: 18 plugins running, the new page loaded in the phone app.

Only files of the page changed (`public/`), nothing on the server and no data, so no new backup. The
owner runs it from this PC, one line; `git switch kacey-signal` first, so the way back never moves:

```
git push; if ($?) { ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && sudo -v && git switch kacey-signal && git fetch origin && git merge --ff-only origin/claude/kacey-signal-redesign && sudo systemctl restart kacey.service" }
```

(`git push` in this branch's folder.) The way back is the same as above.

## KC 2.0.19: everything in the data has its place

**Prepared 2026-12-28, step 1 done at 01:35 (pushed, backups checked, branch `kacey-2.0.18`); the switch waits for the owner.** What moves (SKELETON-API.md §4.0 has the rules):

| What | From | To |
|---|---|---|
| the tasks' lists, the tags | `core_kv` `tasks:checklists`, `tasks:tags` | `p_tasks_checklist`, `_checklist_item`, `_tag` |
| finished mornings, the nights' times | `core_kv` `…:morning.history`, `…:night.log` | `p_night_and_morning_morning_day`, `_morning_item`, `_night_log` |
| the conversation list | `core_kv` `chat.sessions` | `core_chat` |
| Úložiště's files | `<app>/data/storage` | `/var/lib/kacey/plugins/storage/files` |
| the brief's audio | `<app>/data/brief-audio` | `/var/lib/kacey/plugins/night-and-morning/brief-audio` |

It happens by itself at the first start. Everything is **copied**; the old kv texts and folders stay, unread.

**Tried on kaceybody 2026-12-28** (Node 22, bwrap without network, on copies of the real databases and files;
`tools/data-check.mjs`): 51 lists with 165 items, 9 tags, 94 mornings, 21 nights, 91 conversations, 1 file and
35 pieces of audio, all the same as before; first start 7.7 s. KC 2.0.18 then started on the converted database
and showed the same lists. The changed plugins' tests pass there. The test folder was deleted.

**1. Preparation** (Claude, after the owner says so; Kacey keeps running). `git push` here, then on kaceybody in
the app's folder. First look for commits Vylepšení made since `a708c79` and take them over:

```
git status --short; git log --oneline a708c79..HEAD      # only the three vits_*.wav, no commit
git branch kacey-2.0.18                                  # the way back
for d in kacey klaus; do node --no-warnings -e "new (require('node:sqlite').DatabaseSync)('/var/lib/kacey/$d.db',{readOnly:true}).exec(\"VACUUM INTO '/var/lib/kacey/$d.db.bak-before-2.0.19'\")"; done
cp -a data ~/Kacey/data-before-2.0.19
mkdir ~/Kacey/data-before-2.0.19/_var && cp -a /var/lib/kacey/{plugins,calendar_data,plugin-versions} ~/Kacey/data-before-2.0.19/_var/
git fetch origin && git merge-base --is-ancestor HEAD origin/claude/kacey-signal-redesign && echo "can go forward"
```

**2. Switch** (the owner, from this PC, not close to the night run, about a minute without Kacey):

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && sudo -v && git switch kacey-signal && git fetch origin && git merge --ff-only origin/claude/kacey-signal-redesign && sudo systemctl restart kacey.service"
```

**3. Check:** `/api/health` says 2.0.19, the same plugins run as before, no errors in the log; the lists and tags
in Úkoly, Historie konverzací, a file from Úložiště on the PC and in the phone app (a big one too), the last brief aloud.

**The way back:**

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && sudo -v && git switch kacey-2.0.18 && sudo systemctl restart kacey.service"
```

2.0.18 reads the old places, so it does not see lists, tags, conversations and files **changed or added after the
switch**; they stay in the new tables and folder. The copying runs once: going forward again shows the new places as
they were left, without what was changed in 2.0.18 meanwhile.

**Done 2026-12-28 01:36:** the owner ran the switch. 2.0.19 (6eec47c) runs without a restart since, 17 plugins on and
timers off as before, database check ok, the new tables hold the same counts as in the trial, the files are in the new
folders. Not tried yet: a big download in the phone app.

**4. Later, only when the owner says so, after a backup:** drop the old kv texts, `<app>/data/storage`,
`<app>/data/brief-audio` and Kacey 1's `kacey_*` tables in klaus.db. That ends the way back to 2.0.18 and to Kacey 1.

## KC 2.0.20: the sign-in (app 1.3)

**Built 2026-12-29; the owner approved the screens. Steps 0 and 1 done at 02:59 (pushed, backups, branch
`kacey-2.0.19`), the switch by the owner at 03:01, app 1.3 in the phone at about the same time; the password and
the PIN set by the owner by 03:04, the phone signed in at 03:04:36 with its relay key.** Nothing changes on kaceybody until a
password is set: the switch and turning the sign-in on are two separate steps. No migration, no new package.

**0. Look first** (reading only): commits Vylepšení made since `6eec47c`, and who on the host calls Kacey without a
browser (`/usr/local/bin/kiosk-session`, nowplayingd, units and timers). Such a caller gets 401 once the sign-in is
on; give it `x-kacey-local` or let it be.

**1. Preparation** (Claude, with the owner's yes): push, then on kaceybody `git branch kacey-2.0.19`, copies of both
databases (`VACUUM INTO … .bak-before-2.0.20`), check that the branch can go forward.

Found 2026-12-29: no commit made there since 6eec47c. The only outside caller is nowplayingd's own page (:8081, the
vinyl): next event, "KC poslouchá" and its voice buttons there stop once the sign-in is on, because the page sends no
cookie. The notebook was powered off and on at 01:55; everything runs. Tried on Node 22 in bwrap on copies of the
real databases: 18 plugins, 31 tables whole, 24,548 notifications, the gate shut after a password, 50 wrong tries end
in a wait of 30 s, `off` opens it again; `core/test/auth.mjs` 21 of 21. The test folder was deleted.

**2. Switch** (the owner): the same command as for 2.0.19. Check: `/api/health` says 2.0.20, everything works without
a password as before.

**3. The app 1.3 in the phone** (USB, the owner's yes). It has to come before the password: app 1.2 throws away
notifications that Kacey refuses with 401.

**4. Turn it on** (the owner types; nobody else sees the password):

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && node --no-warnings tools/auth.mjs password && node --no-warnings tools/auth.mjs pin"
```

**5. Check on every device:** sign in on the PC and in the phone, fingerprint after a minute away, a notification
arrives, the display is locked and opens with the PIN and from the phone, "KC", lights, music, the preview in
Vylepšení. Unplug the charger for 30 s: the display locks.

**If anybody is locked out** (always works, SSH does not depend on Kacey):

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && node --no-warnings tools/auth.mjs off"
```

**The way back:** `git switch kacey-2.0.19` and a restart. 2.0.19 does not know `auth.json`, so it asks for nothing.

**6. At the notebook, afterwards:** the kiosk under its own user without access to the data (its browser runs as the
owner of the data today), the second way in (SSH key over the home network), the file rights, then the encrypted volume.

# The display under its own user

**On since 2026-12-29 11:47** (the owner ran it): display, page, sound rights and the second monitor's socket are in
place, Kacey's data closed to it. The first run left two things to put right; the fixed script ran at 12:12 (`on` again
only sets the display up anew, Kacey and the voice keep running):
the new user's browser asked "Set as Default Browser?" over the lock screen (its setting had not come along), and F11
came before the slow window, so the address bar stayed. The script also took `kiosk-session`'s own `curl` for the page
and checked too early (two false errors), and the panel stayed dark because Kacey had put it to sleep at 09:51 and lights
it only at a touch. After 12:12 a picture of the display (`grim`) shows the clock, no question, and fullscreen on, but
the address bar still over the page about a minute later; Escape does not hide it. Supposed, not confirmed: it goes at
the first pointer move.

`tools/kiosk-user.sh`
gives `kiosk.service` the user `kacey-kiosk` (no password, no shell, no sudo) by a drop-in, copies the browser's
profile (wake-word samples, microphone permission) and closes `/var/lib/kacey` to others (700). The three things that
worked only because everything was one user are described at the top of the script: sound (`audio`), Moonlight's
socket (`kiosk-share-screen.service`), the decoder (`render`).

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && sudo -v && git fetch origin && git merge --ff-only origin/claude/kacey-signal-redesign && sudo bash tools/kiosk-user.sh on"
```

- Not between 03:30 and the end of the brief: it restarts Kacey and the owner's services (voice, speech recognition,
  lights, music). The display comes up locked.
- When the page does not open within 4 minutes, the script goes back by itself. By hand: the same with
  `sudo bash tools/kiosk-user.sh off`; without the file in the checkout:
  `git show kacey-signal:tools/kiosk-user.sh | sudo bash -s off`. The user, the groups and the 700 stay, they do no harm.
- `sudo bash tools/kiosk-user.sh status` says what holds; exit code 1 when something does not.

**Tried** in a throwaway copy of Ubuntu 26.04 under WSL (an overlay in RAM, its own systemd, stand-ins for Kacey, the
browser and spotifyd): on, a killed display, off, a display that does not come up, and the checks failing when the
rights are opened again. **Only the notebook can tell:** the picture (cage, Epiphany), the microphone and "KC", Kacey's
voice while Spotify plays, the second monitor.

**Check by eye and ear afterwards:** clock and PIN, "KC" and the spoken answer, Spotify together with her voice,
a light, the second monitor on and off.

# The display reaches Kacey and nothing else (KC 2.0.21)

**On since 2026-12-29 13:35** (the owner ran it): the rule loaded before the browser, the display holds one connection, to Kacey; the other services run. The owner's check (vinyl with Spotify, "KC", light, second monitor) is open. The owner found that the address bar shows when the pointer touches the top edge, on
the locked display too; from there :8080 (lights) and :8081 (music) opened without the PIN. The same script now loads
an nftables table of its own (`inet kacey_kiosk`, `/usr/local/sbin/kiosk-only-kacey`, run by `kiosk.service` before
the browser): the user `kacey-kiosk` may connect to 127.0.0.1:8082 and nowhere else. Every closing rule names that user,
the policy is accept: SSH, Tailscale and the other services are not touched. The vinyl framed :8081 in the kiosk page, so
it goes through Kacey now (`/hudba/`); the script refuses to run with an older Kacey.

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && sudo -v && { git branch kacey-2.0.20 2>/dev/null || true; } && git fetch origin && git merge --ff-only origin/claude/kacey-signal-redesign && sudo systemctl restart kacey.service && sudo bash tools/kiosk-user.sh on"
```

- Restarts Kacey (about a minute) and the display (up to 3 minutes; locked afterwards). Not between 03:30 and the end of the brief.
- **The way back**, the rule only: `sudo nft delete table inet kacey_kiosk` (until the display starts again); everything:
  `sudo bash tools/kiosk-user.sh off`, then `git switch kacey-2.0.20` and a restart of Kacey.
- Not used: Epiphany's `disable-arbitrary-url`. With it the browser refuses the address on its command line and exits
  (`ephy-main.c`, 49.2). Files that every user of the notebook may read still open by `file://`; Kacey's data are not among them.

**Tried** in the throwaway Ubuntu (nftables 1.1.6): the display's user reaches only 127.0.0.1:8082 (not :22, :8080, :8081,
another address, IPv6, UDP), the owner and root reach everything; the rule comes back with the display; a rule that does
not load leaves the display off; `off` takes it away. On the PC the kiosk page with nowplayingd's real page and made-up
music: record, socket, Kacey's corner and "Otevřít Kacey". **Only the notebook can tell:** the vinyl with real Spotify, "KC".

# Locations and transfers (KC 2.0.23, app 1.4)

**On since 2026-12-29 22:58** (the owner ran it): KC 2.0.23 runs, the plugin is loaded, everything asks for the sign-in. App 1.4 is in the phone and tracking on since 2026-12-30 (the owner: it works well). The line that did it:

```
ssh -t kaceybody@kaceybody "cd ~/Kacey/Kacey-Klaus-Claude-based-assistant && sudo -v && git switch kacey-signal && { git branch kacey-2.0.21 2>/dev/null || true; } && git fetch origin && git merge --ff-only origin/claude/kacey-lokace && sudo install -m 700 tools/backup.sh /usr/local/sbin/kacey-backup && sudo systemctl restart kacey.service"
```

- Not between 03:30 and the end of the brief. Kacey is away for about a minute; the display comes up locked.
- The migration only adds tables `p_location_*`; Kacey copies kacey.db before it by itself (`/var/lib/kacey/backups`).
- `tools/backup.sh` goes along because the kept map tiles stay out of the backups.
- **The way back:** `git switch kacey-2.0.21` and a restart. The new tables stay and do no harm.
- Tracking is **off** until the owner switches it on: Lokace, „Zapnout sledování“, then the phone app 1.4 asks for the position.
- kaceybody reaches tile.openstreetmap.org for the map; without it the page works, only without the picture under it.
