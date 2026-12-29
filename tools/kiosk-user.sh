#!/usr/bin/env bash
# The bedside display under its own user, who cannot reach Kacey's data.
# docs/redesign/MIGRATION.md, "The display under its own user".
#
#   sudo bash tools/kiosk-user.sh on       switch it (goes back by itself when the display does not come up);
#                                          when it is switched already, set the display up again
#   sudo bash tools/kiosk-user.sh off      the display under the owner again, as before
#   sudo bash tools/kiosk-user.sh status   what holds and what does not; changes nothing
#
# The display's user reaches Kacey on this machine (127.0.0.1:8082) and nothing else: not the lights' and
# the music's own pages, which know no sign-in, not the internet. Epiphany shows its address bar when the
# pointer touches the top edge, and has no setting to take it away; its lockdown `disable-arbitrary-url` is
# no way out, with it the browser refuses the address it is started with and exits. The rule names that one
# user only, so SSH, Tailscale and everybody else are never touched by it.
#
# Only kiosk.service's user changes, by a drop-in. Three things worked because the display and the
# rest were one user, and are kept here:
#   sound    the page and spotifyd mix on one card (ALSA dmix): both are in the group `audio`
#   monitor  Moonlight (the owner's snap) draws into the display's compositor, and its AppArmor
#            profile takes only a socket the owner owns, in the owner's /run/user: handed over by
#            kiosk-share-screen.service
#   decoder  /dev/dri/renderD* was open to the owner only as the one at the screen: group `render`
set -euo pipefail

OWNER="${KIOSK_OWNER:-kaceybody}"
KIOSK=kacey-kiosk
KIOSK_HOME=/var/lib/kacey-kiosk
DATA="${KIOSK_DATA:-/var/lib/kacey}"
DROPIN=/etc/systemd/system/kiosk.service.d/zz-own-user.conf
SHARE_UNIT=/etc/systemd/system/kiosk-share-screen.service
SHARE_BIN=/usr/local/sbin/kiosk-share-screen
SESSION=/usr/local/bin/kiosk-session
ONLY_BIN=/usr/local/sbin/kiosk-only-kacey
TABLE=kacey_kiosk
PORT="${KIOSK_PORT:-8082}"

say() { printf '%s\n' "$*"; }
die() { say "CHYBA: $*" >&2; exit 1; }
problems=0
check() { # text, command...
  local text="$1"; shift
  if "$@" >/dev/null 2>&1; then say "  ok     $text"; else say "  CHYBA  $text"; problems=$((problems + 1)); fi
}
as_kiosk() { runuser -u "$KIOSK" -- "$@"; }
# bash asks the kernel; Ubuntu 26.04's own `test` leaves out the supplementary groups.
can_write() { runuser -u "$1" -- bash -c '[ -w "$1" ]' _ "$2"; }
kiosk_cannot() { ! as_kiosk "$@"; }

[ "$(id -u)" = 0 ] || die "spusť to přes sudo"
OWNER_UID="$(id -u "$OWNER")" || die "uživatel $OWNER tu není"
OWNER_HOME="$(getent passwd "$OWNER" | cut -d: -f6)"

make_user() {
  if ! id "$KIOSK" >/dev/null 2>&1; then
    # A regular user (uid >= 1000): logind starts a session bus only for those, and Epiphany needs one.
    # No password and no shell: nobody signs in as this one.
    useradd --create-home --home-dir "$KIOSK_HOME" --shell /usr/sbin/nologin --comment "Displej u postele" "$KIOSK"
  fi
  chmod 700 "$KIOSK_HOME"
  usermod -aG audio "$KIOSK"
  usermod -aG audio,render "$OWNER"
}

# The page keeps the wake-word samples and the microphone permission in the browser's profile.
copy_profile() {
  local from="$OWNER_HOME/.local/share/epiphany" to="$KIOSK_HOME/.local/share/epiphany"
  [ -d "$from" ] || return 0
  [ -e "$to" ] && return 0
  mkdir -p "$KIOSK_HOME/.local/share"
  rm -rf "$to.new"; cp -a "$from" "$to.new"
  rm -rf "$to.new"/session_state.xml* "$to.new"/ephy-history.db* "$to.new"/.goutputstream-*
  chown -Rh "$KIOSK:$KIOSK" "$KIOSK_HOME/.local"
  mv "$to.new" "$to"
}

# The browser as that user, with its own settings folder and a bus of its own.
kiosk_settings() { as_kiosk env -i PATH="$PATH" HOME="$KIOSK_HOME" LANG=C.UTF-8 dbus-run-session -- gsettings "$@" 2>/dev/null; }
no_questions() { [ "$(kiosk_settings get org.gnome.Epiphany ask-for-default)" = false ]; }
# A new user's browser asks whether to be the default one, over the lock screen, and takes the F11 with it.
set_browser() { kiosk_settings set org.gnome.Epiphany ask-for-default false || true; }

# Every closing rule names the display's user: a packet of nobody's (forwarded, the kernel's own) matches none.
write_only_kacey() {
  local id; id="$(id -u "$KIOSK")"
  cat > "$ONLY_BIN" <<EOF
#!/usr/sbin/nft -f
# The bedside display ($KIOSK) reaches Kacey on this machine and nothing else. Written by tools/kiosk-user.sh.
table inet $TABLE
delete table inet $TABLE
table inet $TABLE {
  chain out {
    type filter hook output priority 0; policy accept;
    meta skuid $id ip daddr 127.0.0.1 tcp dport $PORT accept
    meta skuid $id meta l4proto tcp reject with tcp reset
    meta skuid $id reject
  }
}
EOF
  chmod 755 "$ONLY_BIN"
}
rules_on() { [[ "$(nft list table inet "$TABLE")" == *"skuid"*"reject"* ]]; }
reaches() { as_kiosk timeout 4 bash -c 'exec 3<>"/dev/tcp/$1/$2"' _ "$1" "$2"; }
cannot_reach() { ! reaches "$@"; }
# The music visual comes through Kacey since 2.0.21; with an older one running, the vinyl would go dark here.
kacey_is_new() {
  local v=""
  for _ in $(seq 60); do   # she may have been restarted a moment ago
    v="$(curl -s -m 5 "http://127.0.0.1:$PORT/api/health" | sed -n 's/.*"version":"\([0-9.]*\)".*/\1/p')" || true
    [ -z "$v" ] || break; sleep 1
  done
  [ -n "$v" ] && [ "$(printf '%s\n' 2.0.21 "$v" | sort -V | head -1)" = 2.0.21 ]
}

# kiosk-session presses F11 five seconds after the browser starts; on a busy machine its window comes
# later and the address bar stays. Wait for the page's own process, which comes after the window.
session_waits() { grep -q 'pgrep -u "$(id -u)" -x WebKitWebProces' "$SESSION"; }
fix_session() {
  [ -f "$SESSION" ] && ! session_waits || return 0
  [ -e "$SESSION.bak-own-user" ] || cp -p "$SESSION" "$SESSION.bak-own-user"
  sed -i -e 's/pgrep -x epiphany /pgrep -u "$(id -u)" -x WebKitWebProces /' -e 's/seq 1 45)/seq 1 180)/' "$SESSION"
}

write_units() {
  cat > "$SHARE_BIN" <<EOF
#!/usr/bin/env bash
# Hands the display's Wayland socket to $OWNER, for the second monitor (Moonlight). Written by tools/kiosk-user.sh.
set -eu
SRC="/run/user/\$(id -u $KIOSK)/wayland-0"; DST="/run/user/$OWNER_UID/wayland-0"
drop() { while mountpoint -q "\$DST"; do umount "\$DST" 2>/dev/null || umount -l "\$DST"; done; rm -f "\$DST"; }
case "\${1:-}" in
  start)
    # Only a socket somebody listens on: a dead one stays in the folder after a crash.
    until awk -v p="\$SRC" '\$4 == "00010000" && \$8 == p { found = 1 } END { exit !found }' /proc/net/unix && [ -S "\$SRC" ] && [ ! -L "\$SRC" ]; do sleep 1; done
    drop
    runuser -u $KIOSK -- chmod 0770 "\$SRC"
    chown -h $OWNER "\$SRC"
    install -o $OWNER -g $OWNER -m 0600 /dev/null "\$DST"
    mount --bind "\$SRC" "\$DST"
    echo "\$SRC -> \$DST"
    exec sleep infinity ;;
  stop) drop ;;
esac
EOF
  chmod 755 "$SHARE_BIN"
  cat > "$SHARE_UNIT" <<EOF
[Unit]
Description=The bedside display's screen for the second monitor (Moonlight)
BindsTo=kiosk.service
After=kiosk.service

[Service]
ExecStart=$SHARE_BIN start
ExecStopPost=$SHARE_BIN stop
EOF
  write_only_kacey
  mkdir -p "$(dirname "$DROPIN")"
  cat > "$DROPIN" <<EOF
# Written by tools/kiosk-user.sh; "off" there takes it away.
[Unit]
Wants=kiosk-share-screen.service

[Service]
User=$KIOSK
# As root, before the browser; when the rule does not load, the display does not start.
ExecStartPre=+$ONLY_BIN
EOF
  systemctl daemon-reload
}

page_open() { # uid; root's own sockets carry no uid; kiosk-session's own curl is not the page
  local open; open="$(ss -tnHep state established "( dport = :$PORT )" | grep -v '"curl"' || true)"; [[ "$open " == *" uid:$1 "* ]]
}
screen_shared() { can_write "$OWNER" "/run/user/$OWNER_UID/wayland-0"; }
wait_for_page() { # uid
  for _ in $(seq 240); do page_open "$1" && return 0; sleep 1; done
  return 1
}
spotify_has_audio() {
  local p; p="$(pgrep -u "$OWNER" -x spotifyd | head -1)"; [ -n "$p" ] || return 0
  local groups; groups="$(sed -n 's/^Groups:[[:space:]]*//p' "/proc/$p/status")"
  [[ " $groups " == *" $(getent group audio | cut -d: -f3) "* ]]
}
kiosk_reads_kacey() {
  local p; p="$(systemctl show kacey.service -p MainPID --value)"
  as_kiosk cat "/proc/$p/environ" || as_kiosk ls "/proc/$p/root/"
}

status() {
  problems=0
  local user; user="$(systemctl show kiosk.service -p User --value)"
  say "Displej běží pod: $user"
  if ! id "$KIOSK" >/dev/null 2>&1; then say "Vlastní uživatel zatím není."; return 0; fi
  local kuid; kuid="$(id -u "$KIOSK")"
  say "Data:"
  check "displej nepřečte data Kacey ($DATA)" kiosk_cannot ls "$DATA"
  check "displej nepřečte tvoji složku ($OWNER_HOME)" kiosk_cannot ls "$OWNER_HOME"
  check "displej nepřečte klíče (/etc/kacey.env)" kiosk_cannot cat /etc/kacey.env
  check "displej nevidí do běžící Kacey" bash -c "! { $(declare -f as_kiosk kiosk_reads_kacey); KIOSK=$KIOSK; kiosk_reads_kacey; }"
  check "displej nemá správcovská práva" kiosk_cannot sudo -n true
  local left; left="$(as_kiosk find /etc /opt /srv /tmp /usr/local /var -user "$OWNER" -type f -size +0 ! -path /tmp/.ses -readable -print 2>/dev/null | head -5 || true)"
  if [ -n "$left" ]; then say "  POZOR  tyhle tvoje soubory displej přečte:"; sed 's/^/         /' <<<"$left"; fi
  [ "$user" = "$KIOSK" ] || return 0
  say "Kam displej smí:"
  check "na Kacey ano" reaches 127.0.0.1 "$PORT"
  check "na stránku světel ne" cannot_reach 127.0.0.1 8080
  check "na stránku hudby ne" cannot_reach 127.0.0.1 8081
  check "na SSH ne" cannot_reach 127.0.0.1 22
  check "nikam jinam taky ne" rules_on
  say "Provoz:"
  check "displej běží" systemctl -q is-active kiosk.service
  check "stránka Kacey je otevřená" page_open "$kuid"
  check "displej smí ke zvuku" can_write "$KIOSK" /dev/snd/controlC0
  check "Spotify smí ke zvuku" spotify_has_audio
  check "druhý monitor má kam kreslit" screen_shared
  check "prohlížeč se na nic neptá" no_questions
  check "celá obrazovka počká na okno" session_waits
}

off() {
  systemctl stop kiosk.service || true
  rm -f "$DROPIN" "$SHARE_UNIT"
  [ ! -x "$SHARE_BIN" ] || "$SHARE_BIN" stop || true
  rm -f "$SHARE_BIN" "$ONLY_BIN"
  nft delete table inet "$TABLE" 2>/dev/null || true
  systemctl daemon-reload
  systemctl start kiosk.service
  if wait_for_page "$OWNER_UID"; then say "Displej běží zase pod uživatelem $OWNER."; else die "displej se do 4 minut neozval: journalctl -u kiosk -n 40"; fi
}

on() {
  systemctl cat kiosk.service >/dev/null 2>&1 || die "kiosk.service tu není"
  command -v nft >/dev/null || die "chybí nft, displej by nešlo omezit. Nic jsem nezměnil."
  kacey_is_new || die "Kacey neběží, nebo je starší než 2.0.21 a na displeji by přestal hrát vinyl. Nic jsem nezměnil."
  local again=0; [ "$(systemctl show kiosk.service -p User --value)" != "$KIOSK" ] || again=1
  # The voice is started again below; with a graphics driver changed under it, it would not come up.
  if [ $again = 0 ] && command -v nvidia-smi >/dev/null; then nvidia-smi >/dev/null 2>&1 || die "ovladač grafiky neodpovídá, hlas by se znovu nerozjel. Nic jsem nezměnil."; fi

  if [ $again = 1 ]; then say "1/4 displej už pod vlastním uživatelem běží, jen ho nastavím znovu"; else say "1/4 uživatel $KIOSK a jeho práva"; fi
  make_user
  say "2/4 displej zhasne, převádím jeho nastavení"; systemctl stop kiosk.service; copy_profile; set_browser; fix_session
  chmod 700 "$DATA"; write_units
  if [ $again = 1 ]; then
    say "3/4 Kacey, hlas, světla a hudba běží dál"
  else
    say "3/4 znovu spouštím Kacey, hlas, světla a hudbu (kvůli novým právům)"
    # Groups are read when a process starts, and the user's services inherit them from the user's manager.
    systemctl restart "user@$OWNER_UID.service"
    systemctl restart --no-block kacey.service
  fi
  say "4/4 spouštím displej, může to trvat i 3 minuty"
  systemctl start kiosk.service
  if ! wait_for_page "$(id -u "$KIOSK")"; then
    say "Displej se pod vlastním uživatelem neozval, vracím ho zpátky. Poslední řádky logu:"
    journalctl -u kiosk.service -n 15 --no-pager -o cat || true
    off; exit 1
  fi
  for _ in $(seq 20); do screen_shared && break; sleep 1; done
  # Kacey leaves a panel she put to sleep dark until somebody touches it: this is that touch.
  curl -s -m 5 -o /dev/null -X POST "http://127.0.0.1:$PORT/api/auth/touch" || true
  sleep 5
  status
  [ "$problems" = 0 ] && say "Hotovo. Displej je zamčený, odemkni ho PINem. Když nesvítí, sáhni na touchpad." || say "Displej běží, ale něco výš nesedí. Zpátky: sudo bash $0 off"
}

case "${1:-}" in
  on) on ;;
  off) off ;;
  status) status; [ "$problems" = 0 ] ;;
  *) sed -n 2,8p "$0"; exit 2 ;;
esac
