#!/usr/bin/env bash
# Moves the inventory app into its own CloudPanel Node.js site, like the collection app.
# Run as root:  bash /opt/inventory/app/scripts/move-to-cloudpanel.sh
# Keeps the database, the accounts, the settings and the address (https://IP:8444).
# If anything fails before the switch, the app keeps running from where it is now.
set -euo pipefail
DOMAIN="${DOMAIN:-inventory.orchem.test}"
SITE_USER="${SITE_USER:-orcheminventory}"
OLD_PORT=3000
NGX="${NGX:-/etc/nginx/sites-enabled/inventory-8444.conf}"
ngx_ok() { if [ -n "${TEST_MODE:-}" ]; then return 0; fi; nginx -t >/dev/null 2>&1 && systemctl reload nginx; }
OLD_USER=inventory; OLD_APP=/opt/inventory/app; OLD_ENV=/opt/inventory/.env; NODE_DIR=/opt/node22; BRANCH=main
say()  { printf '\n\033[1;35m== %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }
gen()  { tr -dc 'abcdefghjkmnpqrstuvwxyz23456789' </dev/urandom | head -c "${1:-10}" || true; }
[ "$(id -u)" = 0 ] || fail "Run this as root."
if [ -f /etc/inventory.conf ]; then . /etc/inventory.conf; fi
if [ "${APP_USER:-inventory}" = "$SITE_USER" ]; then echo "The app is already in CloudPanel at ${APP}."; exit 0; fi
[ -d "$OLD_APP/.git" ] && [ -f "$OLD_ENV" ] || fail "The app was not found in $OLD_APP."
command -v clpctl >/dev/null 2>&1 || [ -n "${TEST_MODE:-}" ] || fail "CloudPanel (clpctl) was not found on this server."
NEW_HOME="/home/$SITE_USER"; NEW_APP="$NEW_HOME/htdocs/$DOMAIN"; NEW_ENV="$NEW_HOME/.env"

OLD_PORT="$(grep -E '^PORT=' "$OLD_ENV" | head -1 | cut -d= -f2)"; OLD_PORT="${OLD_PORT:-3000}"
port_busy() { ss -ltnH "( sport = :$1 )" 2>/dev/null | grep -q .; }

say "1/5 CloudPanel site $DOMAIN"
PORT=""
if id "$SITE_USER" >/dev/null 2>&1; then
  PORT="$(cat "/home/$SITE_USER/.inventory-port" 2>/dev/null || true)"
else
  # Port 3000 belongs to the running app (and CloudPanel may have it for another site): use a free one.
  for p in 3100 3101 3102 3103 3104 3105 3106 3107 3108 3109; do
    port_busy "$p" && continue
    if clpctl site:add:nodejs --domainName="$DOMAIN" --nodejsVersion=22 --appPort="$p" \
         --siteUser="$SITE_USER" --siteUserPassword="$(gen 20)Aa1!"; then PORT="$p"; break; fi
    id "$SITE_USER" >/dev/null 2>&1 && break
  done
fi
id "$SITE_USER" >/dev/null 2>&1 || fail "CloudPanel did not create the site. Nothing changed."
[ -n "$PORT" ] || fail "Could not find a free port for the site. Nothing changed."
echo "$PORT" > "/home/$SITE_USER/.inventory-port"
echo "The app will listen inside the server on port $PORT."
mkdir -p "$NEW_APP"

say "2/5 Copying the app into the site"
# The automatic update waits until the move is finished.
mkdir -p /var/lib/inventory-update; exec 9>/var/lib/inventory-update/lock
flock -w 900 9 || fail "An update is still running. Try again in a few minutes. Nothing changed."
# Anything CloudPanel put in the new folder is kept aside, not deleted.
if [ -n "$(ls -A "$NEW_APP" 2>/dev/null)" ] && [ ! -d "$NEW_APP/.git" ]; then
  mkdir -p "$NEW_HOME/cloudpanel-default-files" && find "$NEW_APP" -mindepth 1 -maxdepth 1 -exec mv -t "$NEW_HOME/cloudpanel-default-files" {} +
fi
cp -a "$OLD_APP/." "$NEW_APP/"
install -m 600 "$OLD_ENV" "$NEW_ENV"
if grep -q '^PORT=' "$NEW_ENV"; then sed -i "s#^PORT=.*#PORT=$PORT#" "$NEW_ENV"; else echo "PORT=$PORT" >> "$NEW_ENV"; fi
chown -R "$SITE_USER:$SITE_USER" "$NEW_APP" "$NEW_ENV"
runuser -u "$SITE_USER" -- git -C "$NEW_APP" status --short >/dev/null || fail "Git does not work in the new folder. Nothing changed."

say "3/5 Switching the service to the new folder"
UNIT=/etc/systemd/system/inventory.service
[ -n "${TEST_MODE:-}" ] || cp "$UNIT" /root/inventory.service.before-move
write_conf() { printf 'APP_USER=%s\nAPP=%s\nENVF=%s\nNODE_DIR=%s\nBRANCH=%s\n' "$1" "$2" "$3" "$NODE_DIR" "$BRANCH" > /etc/inventory.conf; }
write_conf "$SITE_USER" "$NEW_APP" "$NEW_ENV"
if [ -z "${TEST_MODE:-}" ]; then
  sed -i -e "s#^User=.*#User=$SITE_USER#" -e "s#^WorkingDirectory=.*#WorkingDirectory=$NEW_APP#" \
         -e "s#^ExecStart=.*#ExecStart=$NODE_DIR/bin/node --env-file=$NEW_ENV server.js#" "$UNIT"
  systemctl daemon-reload && systemctl restart inventory 9>&-
else
  pkill -u "$OLD_USER" -f server.js || true; sleep 1
  runuser -u "$SITE_USER" -- bash -c "cd '$NEW_APP' && nohup '$NODE_DIR/bin/node' --env-file='$NEW_ENV' server.js > '$NEW_HOME/app.log' 2>&1 < /dev/null &" 9>&-
fi
ok=""; for i in $(seq 1 30); do curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && { ok=1; break; }; sleep 1; done
# Point the https://IP:8444 address at the new port.
if [ -n "$ok" ] && [ -f "$NGX" ]; then
  cp "$NGX" /root/inventory-8444.conf.before-move
  sed -i "s#127.0.0.1:$OLD_PORT#127.0.0.1:$PORT#" "$NGX"
  if ngx_ok; then echo "The 8444 address now goes to port $PORT."
  else cp /root/inventory-8444.conf.before-move "$NGX"; ngx_ok || true; ok=""; fi
fi
if [ -z "$ok" ]; then
  echo "Something did not work in the new folder. Going back to the old one."
  write_conf "$OLD_USER" "$OLD_APP" "$OLD_ENV"
  if [ -z "${TEST_MODE:-}" ]; then cp /root/inventory.service.before-move "$UNIT"; systemctl daemon-reload; systemctl restart inventory 9>&-; fi
  fail "Move cancelled. The app runs as before. See: journalctl -u inventory -n 50 --no-pager"
fi

say "4/5 Automatic updates from GitHub"
install -m 755 "$NEW_APP/scripts/inventory-update.sh" /usr/local/bin/inventory-update
exec 9>&-; /usr/local/bin/inventory-update --adopt || true
/usr/local/bin/inventory-update >/dev/null && echo "Updates from GitHub work from the new folder."

say "5/5 Cleaning up the old copy"
# The server's own backup copies go with the app; if they can't be moved, the old folder stays.
OLD_BK=/opt/inventory/inventory-backups; NEW_BK="$(dirname "$NEW_APP")/inventory-backups"
if [ -d "$OLD_BK" ]; then
  mkdir -p "$NEW_BK" && cp -an "$OLD_BK/." "$NEW_BK/" && chown -R "$SITE_USER:$SITE_USER" "$NEW_BK" && chmod 700 "$NEW_BK" ||
    { echo "Could not move the backup copies, so the old folder /opt/inventory was kept."; OLD_KEEP=1; }
fi
[ -n "${OLD_KEEP:-}" ] || rm -rf /opt/inventory
userdel "$OLD_USER" 2>/dev/null || true
if [ -z "${TEST_MODE:-}" ] && clpctl site:delete --domainName=159.65.127.117.sslip.io --force >/dev/null 2>&1; then
  echo "Removed the unused CloudPanel site 159.65.127.117.sslip.io."
fi

printf '\n\033[1;32m====================================================\033[0m\n'
printf '\033[1;32m  Done. The app now lives in CloudPanel:\033[0m\n'
printf '  Site:    %s  (site user: %s)\n' "$DOMAIN" "$SITE_USER"
printf '  Files:   %s\n' "$NEW_APP"
printf '  Address: unchanged (https://IP:8444)\n'
printf '\033[1;32m====================================================\033[0m\n'
