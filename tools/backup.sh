#!/usr/bin/env bash
# Kacey's encrypted backup, every night by itself. docs/redesign/ZALOHY.md
#
#   sudo bash tools/backup.sh install          set it up, ask for the password, back up now, try a restore
#   sudo bash tools/backup.sh run              back up now (the timer calls this)
#   sudo bash tools/backup.sh test             restore the latest one aside, check it, delete the copy
#   sudo bash tools/backup.sh restore FOLDER [ID]   restore into an empty folder; running Kacey is not touched
#   sudo bash tools/backup.sh status           what there is and when it last worked
#   sudo bash tools/backup.sh off              stop the timer; the backups stay
#
# restic keeps the backups (encrypted, each night only what changed). Two keys open them: the owner's
# password, which is stored nowhere, and a random one only root reads, for the nightly run.
# The databases are copied by SQLite itself, as their owner: a plain copy of a running database may be
# torn, and root opening it could leave files behind that Kacey cannot write.
set -euo pipefail

OWNER="${BACKUP_OWNER:-kaceybody}"
DATA="${BACKUP_DATA:-/var/lib/kacey}"
ROOT="${BACKUP_ROOT:-/var/backups/kacey}"
REPO="$ROOT/restic"
CONF=/etc/kacey-backup
KEY="$CONF/key"
BIN=/usr/local/sbin/kacey-backup
UNIT=/etc/systemd/system/kacey-backup
PORT="${KACEY_PORT:-8082}"
KEEP=(--keep-daily 7 --keep-weekly 4 --keep-monthly 6)
MIN_FREE_MB="${BACKUP_MIN_FREE_MB:-5000}"
PASSWORD_MIN=12

say() { printf '%s\n' "$*"; }
die() { say "CHYBA: $*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die "spusť to přes sudo"
OWNER_HOME="$(getent passwd "$OWNER" | cut -d: -f6)"; [ -n "$OWNER_HOME" ] || die "uživatel $OWNER tu není"
umask 077
export RESTIC_CACHE_DIR="$ROOT/cache" RESTIC_PROGRESS_FPS=0.1

r() { restic --repo "$REPO" --password-file "$KEY" "$@"; }
installed() { [ -s "$KEY" ] && [ -f "$REPO/config" ]; }
need() { installed || die "záloha ještě není nastavená: sudo bash tools/backup.sh install"; }

# What goes in, when it is there. Code that git or a package brings back is left out below.
sources() {
  local p
  for p in "$DATA" "$OWNER_HOME/.claude" "$OWNER_HOME/Kacey" "$OWNER_HOME/kaceyBody_tools" "$OWNER_HOME/xtts-setup" "$OWNER_HOME/.config" \
    "$OWNER_HOME"/*.json /etc/kacey.env /etc/systemd/system /usr/local/bin /usr/local/sbin /var/lib/kacey-kiosk/.local/share/epiphany; do
    [ ! -e "$p" ] || printf '%s\n' "$p"
  done
}
excludes() {
  cat <<EOF
$DATA/kacey.db
$DATA/kacey.db-wal
$DATA/kacey.db-shm
$DATA/klaus.db
$DATA/klaus.db-wal
$DATA/klaus.db-shm
$DATA/*.bak*
$DATA/backups
$DATA/plugins/location/tiles
$OWNER_HOME/.claude/.credentials.json
$OWNER_HOME/Kacey/data-before-*
$OWNER_HOME/Kacey/kacey-upgrades
node_modules
.venv
.venv-*
venv
__pycache__
.cache
Cache
CacheStorage
EOF
}

# A whole copy of each database, made and checked under the user who owns it.
copy_databases() { # folder
  local db
  for db in kacey klaus; do
    [ -f "$DATA/$db.db" ] || { say "  $db.db tu není, přeskakuju"; continue; }
    runuser -u "$OWNER" -- python3 - "$DATA/$db.db" "$1/$db.db" <<'PY'
import sqlite3, sys
src, dst = sys.argv[1:]
c = sqlite3.connect(f'file:{src}?mode=ro', uri=True, timeout=60)
c.execute('VACUUM INTO ?', (dst,)); c.close()
d = sqlite3.connect(f'file:{dst}?mode=ro', uri=True)
ok = d.execute('PRAGMA integrity_check').fetchone()[0]
if ok != 'ok': sys.exit(f'{src}: {ok}')
PY
  done
}

# Kacey shows it among the notifications; without her it is in the journal: journalctl -u kacey-backup
tell_kacey() { # text
  python3 - "$DATA/auth.json" "$PORT" "$1" <<'PY' || true
import json, sys, time, urllib.request
auth, port, text = sys.argv[1:]
h = {'content-type': 'application/json'}
try: h['x-kacey-local'] = json.load(open(auth))['localKey']
except Exception: pass
now = int(time.time() * 1000)
body = {'device': 'kaceybody', 'items': [{'key': f'kacey-backup-{now}', 'package': 'kacey.backup', 'app': 'Záloha Kacey', 'posted_at': now, 'title': 'Záloha se nepovedla', 'text': text}]}
urllib.request.urlopen(urllib.request.Request(f'http://127.0.0.1:{port}/api/notify', json.dumps(body).encode(), h), timeout=10).read()
PY
}

STAGE=""
clean() { if [ -n "$STAGE" ]; then rm -rf -- "$STAGE"; fi; }

backup() {
  need
  exec 9> "$ROOT/lock"; flock -n 9 || die "záloha už běží"
  local free; free="$(df -Pm "$ROOT" | awk 'NR == 2 { print $4 }')"
  [ "$free" -ge "$MIN_FREE_MB" ] || die "na disku zbývá jen $free MB"
  # Always the same path, so that restic compares a night with the one before.
  STAGE="$ROOT/stage"; trap clean EXIT; clean
  mkdir -p "$STAGE"; chmod 711 "$ROOT"; chown "$OWNER" "$STAGE"
  copy_databases "$STAGE"
  excludes > "$ROOT/excludes"
  r unlock --quiet
  sources > "$ROOT/sources"; echo "$STAGE" >> "$ROOT/sources"
  # 3 = a file vanished or could not be read while it ran; the rest is in and the snapshot exists.
  local code=0; r backup --quiet --host kaceybody --tag kacey --exclude-file "$ROOT/excludes" --files-from-verbatim "$ROOT/sources" || code=$?
  [ $code = 0 ] || [ $code = 3 ] || die "restic skončil s kódem $code"
  r forget --quiet --host kaceybody --tag kacey --group-by host,tags "${KEEP[@]}" --prune
  # Sundays: read a tenth of the stored data back, to learn of a dying disk in time.
  if [ "$(date +%u)" = 7 ]; then r check --quiet --read-data-subset=10%; else r check --quiet; fi
  date '+%F %T' > "$ROOT/last"
  say "Záloha hotová: $(cat "$ROOT/last"), zabírá $(du -sh "$REPO" | cut -f1)."
}

run() {
  # In a shell of its own: `set -e` does not work inside a condition.
  local out code
  out="$(mktemp -d)"
  { code=0; bash "$0" run-inner 2>&1 || code=$?; echo $code > "$out/code"; } | tee "$out/log"
  code="$(cat "$out/code")"
  [ "$code" = 0 ] || tell_kacey "$(tail -n 1 "$out/log" | cut -c1-300)"
  rm -rf -- "$out"; return "$code"
}

restore_to() { # folder, id
  r restore "${2:-latest}" --quiet --target "$1"
}

restore() { # folder, id
  need; [ -n "${1:-}" ] || die "kam? sudo bash tools/backup.sh restore /cesta/k/prázdné/složce"
  [ ! -e "$1" ] || [ -z "$(ls -A "$1")" ] || die "$1 není prázdná, nic nepřepisuju"
  mkdir -p "$1"; restore_to "$1" "${2:-latest}"
  say "Obnoveno do $1. Databáze: $1$ROOT/stage, soubory: $1$DATA. Běžící Kacey se nic nezměnilo."
}

try_restore() {
  need
  local t; t="$(mktemp -d "$ROOT/try.XXXXXX")"; STAGE="$t"; trap clean EXIT
  restore_to "$t"
  python3 - "$t$ROOT/stage" "$DATA" "$t$DATA" <<'PY'
import os, sqlite3, sys
copies, data, files = sys.argv[1:]
bad = 0
def line(ok, text):
    global bad
    bad += not ok; print(f"  {'ok    ' if ok else 'CHYBA '} {text}")
for name in ('kacey', 'klaus'):
    if not os.path.exists(f'{data}/{name}.db'): continue
    p = f'{copies}/{name}.db'
    if not os.path.exists(p): line(False, f'{name}.db v záloze chybí'); continue
    c = sqlite3.connect(f'file:{p}?mode=ro&immutable=1', uri=True)
    tables = [t for (t,) in c.execute("SELECT name FROM sqlite_master WHERE type='table' AND sql NOT LIKE 'CREATE VIRTUAL%'")]
    rows = sum(c.execute(f'SELECT count(*) FROM "{t}"').fetchone()[0] for t in tables)
    line(c.execute('PRAGMA integrity_check').fetchone()[0] == 'ok' and rows > 0, f'{name}.db je celá: {len(tables)} tabulek, {rows} záznamů')
def count(root): return sum(len(f) for _, _, f in os.walk(root))
if os.path.isdir(f'{data}/plugins'):
    live, back = count(f'{data}/plugins'), count(f'{files}/plugins')
    line(back > 0 or live == 0, f'soubory pluginů: v záloze {back}, teď {live}')
sys.exit(1 if bad else 0)
PY
}

ask_password() { # sets PASSWORD
  local a b
  while :; do
    read -rsp "Heslo k zálohám (aspoň $PASSWORD_MIN znaků, nic se nevypisuje): " a || die "heslo nepřišlo"; echo
    [ "${#a}" -ge "$PASSWORD_MIN" ] || { say "Je krátké."; continue; }
    read -rsp "Ještě jednou: " b || die "heslo nepřišlo"; echo
    [ "$a" = "$b" ] && break; say "Nejsou stejná."
  done
  PASSWORD="$a"
}

write_units() {
  install -m 700 "$0" "$BIN"
  cat > "$UNIT.service" <<EOF
[Unit]
Description=Kacey's encrypted backup

[Service]
Type=oneshot
ExecStart=/bin/bash $BIN run
Nice=19
IOSchedulingClass=idle
EOF
  cat > "$UNIT.timer" <<EOF
[Unit]
Description=Kacey's encrypted backup, every night

[Timer]
OnCalendar=*-*-* 05:30
Persistent=true

[Install]
WantedBy=timers.target
EOF
  chmod 644 "$UNIT.service" "$UNIT.timer"
  systemctl daemon-reload; systemctl enable --quiet --now kacey-backup.timer
}

install_all() {
  command -v python3 >/dev/null || die "chybí python3"
  command -v restic >/dev/null || { say "Instaluju restic"; apt-get install -y -qq --no-install-recommends restic >/dev/null; }
  mkdir -p "$CONF" "$ROOT"; chmod 700 "$CONF"
  if installed; then
    say "1/3 zálohy už nastavené jsou, heslo nechávám"
  else
    [ ! -e "$REPO" ] || die "$REPO existuje, ale klíč k němu chybí. Nic nepřepisuju."
    say "1/3 heslo, kterým zálohu otevřeš i bez tohohle počítače. Ulož si ho do správce hesel."
    ask_password
    # Built aside and moved at the end: an interrupted set-up leaves no repository without the owner's key.
    rm -rf -- "$REPO.new"; [ -s "$KEY" ] || head -c 32 /dev/urandom | base64 > "$KEY"
    restic --repo "$REPO.new" --password-file "$KEY" init --quiet
    restic --repo "$REPO.new" --password-file "$KEY" key add --quiet --new-password-file <(printf '%s' "$PASSWORD") >/dev/null
    RESTIC_PASSWORD="$PASSWORD" restic --repo "$REPO.new" cat config >/dev/null || die "tvým heslem se záloha neotevřela"
    unset PASSWORD; mv "$REPO.new" "$REPO"
    say "  ok     tvoje heslo zálohu otevře"
  fi
  say "2/3 první záloha, může trvat několik minut"; run || die "záloha se nepovedla, časovač jsem nezapnul"
  say "3/3 zkouška obnovy"; ( try_restore ) || die "obnova nesedí, časovač jsem nezapnul"
  write_units
  say "Hotovo. Další záloha: každý den v 5:30."
}

status() {
  need
  say "Naposledy hotová: $(cat "$ROOT/last" 2>/dev/null || echo nikdy)"
  say "Místo: $REPO, $(du -sh "$REPO" | cut -f1); na disku volno $(df -Ph "$ROOT" | awk 'NR == 2 { print $4 }')"
  systemctl is-active --quiet kacey-backup.timer && say "Časovač: zapnutý" || say "Časovač: VYPNUTÝ"
  r snapshots --compact
}

case "${1:-}" in
  install) install_all ;;
  run) run ;;
  run-inner) backup ;;
  test) try_restore ;;
  restore) restore "${2:-}" "${3:-latest}" ;;
  status) status ;;
  off) systemctl disable --now kacey-backup.timer; say "Časovač je vypnutý, zálohy zůstaly v $REPO." ;;
  *) sed -n 2,10p "$0"; exit 2 ;;
esac
