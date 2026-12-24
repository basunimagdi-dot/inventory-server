#!/usr/bin/env bash
# inventory-update: brings a new version of the inventory app from GitHub, safely.
# Runs as root every minute (inventory-update.timer). This file in the repository is its only source; it is
# copied to /usr/local/bin by install-server.sh, move-to-cloudpanel.sh and safe-update.sh, never by a pull.
#   1. looks for a version other than the one installed (written in $STATE/installed)
#   2. prepares it in a separate folder: packages when they changed, and a syntax check. The running app isn't touched
#   3. switches, restarts, and waits until the app answers
#   4. no answer: goes back to the version before it, and leaves that one alone until a newer one comes
# An update cut in the middle (power, reboot) is undone by the next run.
#   inventory-update            look for a new version now
#   inventory-update --status   what is installed, and what was refused
#   inventory-update --retry    try a refused version again
#   inventory-update --check    is everything it needs here? (changes nothing)
#   inventory-update --adopt    write down the version that is running now (used by the installers)
set -uo pipefail

CONF="${INVENTORY_CONF:-/etc/inventory.conf}"; UNIT="${INVENTORY_UNIT:-/etc/systemd/system/inventory.service}"
STATE="${INVENTORY_STATE:-/var/lib/inventory-update}"; HEALTH_WAIT="${HEALTH_WAIT:-60}"; PAUSE="${PAUSE:-2}"
APP_USER=inventory; APP=/opt/inventory/app; ENVF=/opt/inventory/.env; NODE_DIR=/opt/node22; BRANCH=main
if [ -f "$CONF" ]; then . "$CONF"
elif [ -f "$UNIT" ]; then # without the file, the service itself says where the app is
  u() { sed -n "s#^$1##p" "$UNIT" | tail -1; }
  v="$(u 'User=')"; APP_USER="${v:-$APP_USER}"; v="$(u 'WorkingDirectory=')"; APP="${v:-$APP}"
  v="$(sed -n 's#^ExecStart=.*--env-file=\([^ ]*\).*#\1#p' "$UNIT" | tail -1)"; ENVF="${v:-$ENVF}"
  v="$(sed -n 's#^ExecStart=\([^ ]*\)/bin/node .*#\1#p' "$UNIT" | tail -1)"; NODE_DIR="${v:-$NODE_DIR}"
fi
# Every removal below names its folder as ${X:?}: with an empty name the script stops instead of deleting something else.
HOME_DIR="$(dirname "${ENVF:?}")"
# Inside .git: the app's user can always write there, it is on the same disk as the app, and git leaves it alone.
NEXT="${APP:?}/.git/inventory-next"; PREV="${APP:?}/.git/inventory-old-modules"

log() { printf '%s\n' "$*"; }
stop() { printf '%s\n' "$*" >&2; exit 1; }
# Everything in the app's folders is done as the app's own user, never as root. (9 is the lock: nobody else may hold it.)
as_app() { runuser -u "$APP_USER" -- env HOME="$HOME_DIR" PATH="$NODE_DIR/bin:$PATH" "$@" 9>&-; }
g() { as_app git -C "$APP" "$@"; }
get() { cat "$STATE/$1" 2>/dev/null || true; }
put() { printf '%s\n' "$2" > "$STATE/$1.new" && sync "$STATE/$1.new" && mv -f "$STATE/$1.new" "$STATE/$1"; }
forget() { local f; for f in "$@"; do rm -f "${STATE:?}/${f:?}"; done; }
short() { printf '%s' "${1:0:7}"; }
healthy() { [ "$(curl -fsS -m 5 "http://127.0.0.1:$PORT/healthz" 2>/dev/null)" = ok ]; }
restart() { timeout 150 systemctl restart inventory 9>&-; }
# Three good answers in a row: a version that starts and falls right after doesn't count.
wait_ok() {
  local end=$((SECONDS + HEALTH_WAIT)) n=0
  while [ "$SECONDS" -lt "$end" ]; do
    if healthy; then n=$((n + 1)); [ "$n" -ge 3 ] && return 0; else n=0; fi
    sleep "$PAUSE"
  done
  return 1
}
lock_of() { g show "$1:package-lock.json" 2>/dev/null | sha256sum | cut -c1-64; } # which packages a version needs

# Puts a version back: its files, and its packages when they were swapped.
restore() {
  as_app rm -f "${APP:?}/.git/index.lock" # left by a git that was cut; nobody else is working here (we hold the lock)
  g reset -q --hard "$1" || return 1
  if [ -d "$PREV" ]; then as_app rm -rf "${APP:?}/node_modules" && as_app mv "$PREV" "$APP/node_modules" || return 1; fi
}
clean() { if [ -e "$NEXT" ] || [ -e "$PREV" ]; then as_app rm -rf "${NEXT:?}" "${PREV:?}"; fi; }

# Nothing is written about the installed version yet: believe the folder only if the app answers and its packages are whole.
adopt() {
  local head; head="$(g rev-parse HEAD)" || return 1
  healthy || return 1
  as_app bash -c 'cd "$1" && npm ls --omit=dev >/dev/null 2>&1' _ "$APP" || return 1
  put installed "$head" && forget bad tries
}

check() {
  local c bad=
  for c in git tar curl flock runuser timeout sha256sum sync systemctl; do command -v "$c" >/dev/null || { log "The command $c is missing. / الأمر $c مش موجود على السيرفر."; bad=1; }; done
  id "$APP_USER" >/dev/null 2>&1 || { log "The user $APP_USER does not exist. / المستخدم $APP_USER مش موجود."; bad=1; }
  [ -z "$bad" ] || return 1
  as_app bash -c 'node -e 0 && npm -v >/dev/null' || { log "Node.js was not found in $NODE_DIR. / برنامج Node مش موجود."; bad=1; }
  as_app timeout 60 git -C "$APP" ls-remote -q origin "$BRANCH" >/dev/null 2>&1 || { log "GitHub does not answer from this server. / السيرفر مش عارف يوصل لـ GitHub."; bad=1; }
  healthy || { log "The app does not answer on port $PORT. / البرنامج مش بيرد دلوقتي."; bad=1; }
  [ -z "$bad" ]
}

# The new version in its own folder: packages, then every script is read once.
prepare() {
  as_app rm -rf "${NEXT:?}" && as_app mkdir -p "$NEXT" || { log "Could not make the folder $NEXT."; return 1; }
  as_app bash -c 'set -o pipefail; git -C "$1" archive "$2" | tar -x -C "$3"' _ "$APP" "$NEW" "$NEXT" || { log "Could not unpack version $(short "$NEW") (is the disk full?)."; return 1; }
  if [ -n "$PACKS" ]; then
    log "Version $(short "$NEW"): installing its packages."
    as_app timeout 600 bash -c 'cd "$1" && npm ci --omit=dev --no-audit --no-fund --loglevel=error' _ "$NEXT" && as_app test -d "$NEXT/node_modules" ||
      { log "The packages of version $(short "$NEW") could not be installed. The running version stays. Trying again in a minute."; return 1; }
  fi
  as_app node --input-type=commonjs - "$NEXT" <<'JS'
const fs = require('fs'), path = require('path'), vm = require('vm'), { spawnSync } = require('child_process');
const root = process.argv[2], bad = [], list = (d, e) => { try { return fs.readdirSync(path.join(root, d)).filter((f) => f.endsWith(e)).map((f) => path.join(d, f)); } catch { return []; } };
for (const f of ['server.js', ...list('lib', '.js'), ...list('scripts', '.js')]) {
  const r = spawnSync(process.execPath, ['--check', path.join(root, f)], { encoding: 'utf8' });
  if (r.error) throw r.error;
  if (r.status !== 0) bad.push(f + ': ' + (/^\w*Error: .*$/m.exec(r.stderr) || [r.stderr.trim().slice(0, 200)])[0]);
}
const page = (name, text) => { try { new vm.Script(text); } catch (e) { bad.push(name + ': ' + e); } };
for (const f of list('public', '.js')) page(f, fs.readFileSync(path.join(root, f), 'utf8'));
for (const f of list('public', '.html')) for (const m of fs.readFileSync(path.join(root, f), 'utf8').matchAll(/<script>([\s\S]*?)<\/script>/g)) page(f, m[1]);
if (bad.length) { console.log(bad.join('\n')); process.exit(3); }
JS
  case $? in
    0) as_app find "${NEXT:?}" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} + # their space is what the switch needs
       return 0;;
    3) return 2;; # a mistake in the code; anything else is this server's problem, not the version's
    *) log "Could not check version $(short "$NEW"). Trying again in a minute."; return 1;;
  esac
}

# Puts the prepared version in place of the running one.
swap() {
  g reset -q --hard "$NEW" || return 1
  [ -n "$PACKS" ] || return 0
  if [ -d "$APP/node_modules" ]; then as_app mv "$APP/node_modules" "$PREV" || return 1; fi
  as_app mv "$NEXT/node_modules" "$APP/node_modules"
}

refuse() { put bad "$NEW $1"; forget tries; as_app rm -rf "${NEXT:?}"; }

main() {
  [ "$(id -u)" = 0 ] || stop "Run this as root."
  case "${1:-}" in ''|--check|--status|--retry|--adopt);; *) stop "Unknown option: $1";; esac
  mkdir -p "$STATE" && chmod 755 "$STATE" || stop "Could not write in $STATE."
  if [ "${1:-}" = --status ]; then
    log "Installed: $(get installed)"; [ -s "$STATE/bad" ] && log "Refused:   $(get bad | cut -d' ' -f1)"; [ -s "$STATE/last" ] && log "Last:      $(get last)"; exit 0
  fi
  [ -d "$APP/.git" ] || stop "The app was not found in $APP."
  [ -f "$ENVF" ] || stop "The settings file $ENVF was not found."
  PORT="$(grep -E '^PORT=' "$ENVF" | tail -1 | cut -d= -f2- | tr -cd 0-9)"; PORT="${PORT:-8080}"
  if [ "${1:-}" = --check ]; then check; exit; fi
  exec 9>"$STATE/lock"
  if ! flock -n 9; then [ -z "${1:-}" ] && exit 0; flock -w 900 9 || stop "Another update is still running."; fi

  if [ "${1:-}" = --adopt ]; then
    adopt || stop "The app is not answering, or its packages are not complete. Nothing was written down."
    log "Installed: $(get installed)"; exit 0
  fi
  [ "${1:-}" = --retry ] && forget bad tries

  # An update that was cut in the middle: back to the version before it.
  local old new n t rc
  read -r old new < <(get switch) || true
  if [ -n "${old:-}" ] && [ "$(get installed)" = "${new:-}" ]; then forget tries bad # it had finished; only the tidying up was cut
  elif [ -n "${old:-}" ]; then
    log "The last update stopped in the middle. Going back to version $(short "$old")."
    restore "$old" || stop "Could not go back to version $(short "$old"). Trying again in a minute."
    restart || true
    wait_ok || log "The app does not answer. See: journalctl -u inventory -n 50 --no-pager"
  fi
  forget switch; clean

  if ! as_app timeout 120 git -C "$APP" fetch -q origin "$BRANCH" 2>&1; then
    as_app find "${APP:?}/.git" -name '*.lock' -type f -mmin +5 -delete # from a fetch that was cut: they would stop every one after it
    stop "Could not reach GitHub. Trying again in a minute."
  fi
  NEW="$(g rev-parse "origin/$BRANCH")" || exit 1
  [ -n "$(get installed)" ] || adopt || true
  local installed head; installed="$(get installed)"; head="$(g rev-parse HEAD)"
  [ "$NEW" = "$installed" ] && [ "$NEW" = "$head" ] && [ -d "$APP/node_modules" ] && exit 0
  read -r t n < <(get bad) || true
  if [ "${t:-}" = "$NEW" ]; then { [ "${n:-0}" = 0 ] || [ "$(date +%s)" -lt "$n" ]; } && exit 0; fi

  OLD="${installed:-$head}"; g cat-file -e "$OLD^{commit}" 2>/dev/null || OLD="$head"
  # "installed" is written only when the packages in the folder are that version's own, so it is enough to compare with it.
  PACKS=; { [ -z "$installed" ] || [ "$(lock_of "$NEW")" != "$(lock_of "$installed")" ] || [ ! -d "$APP/node_modules" ]; } && PACKS=1
  prepare; rc=$?
  if [ "$rc" = 2 ]; then
    refuse 0; put last "$(date '+%F %T') refused $(short "$NEW"): a mistake in the code"
    stop "Version $(short "$NEW") has a mistake in its code and was not installed. The running version stays. Waiting for a newer one."
  fi
  [ "$rc" = 0 ] || exit 1

  # A version that got the server killed three times isn't tried a fourth time.
  read -r t n < <(get tries) || true; [ "${t:-}" = "$NEW" ] || n=0; n=$((${n:-0} + 1))
  if [ "$n" -gt 3 ]; then refuse 0; stop "Version $(short "$NEW") was cut in the middle 3 times. Waiting for a newer one."; fi
  [ "$installed" = "$NEW" ] && forget installed # the folder was changed by hand: not finished until it is put right
  put tries "$NEW $n" && put switch "$OLD $NEW" || stop "Could not write in $STATE (is the disk full?). Nothing changed."

  if ! swap; then # the app wasn't restarted, so the old version is still running
    restore "$OLD" && forget switch tries
    stop "Version $(short "$NEW") could not be put in place (is the disk full?). The running version stays. Trying again in a minute."
  fi
  if restart && wait_ok; then
    sync; put installed "$NEW"; put last "$(date '+%F %T') updated $(short "$OLD") -> $(short "$NEW")"
    forget tries bad switch; clean
    log "Updated $(short "$OLD") -> $(short "$NEW")"; exit 0
  fi

  log "Version $(short "$NEW") did not start. Going back to version $(short "$OLD"). Why: journalctl -u inventory -n 80 --no-pager"
  restore "$OLD" || stop "Could not go back to version $(short "$OLD"). Trying again in a minute."
  restart || true
  if wait_ok; then
    refuse 0; put last "$(date '+%F %T') $(short "$NEW") did not start, went back to $(short "$OLD")"; forget switch
    stop "Version $(short "$OLD") is running again. Version $(short "$NEW") won't be tried again; waiting for a newer one."
  fi
  # Neither answers: the reason is probably not the code (the database, the disk), so this version gets another chance.
  refuse "$(($(date +%s) + 600))"; forget switch
  stop "Version $(short "$OLD") does not answer either. Check the database: systemctl status postgresql. Trying the new version again in 10 minutes."
}
main "$@"
exit
# inventory-update: end of file
