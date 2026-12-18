#!/usr/bin/env bash
# One-time setup (and safe to run again) on a CloudPanel server.
# Run as root:  bash scripts/setup-cloudpanel.sh <site-user> <domain> [app-port]
# It installs PostgreSQL, creates the database, writes .env, installs the app,
# and runs it as a system service that starts again after a reboot.
set -euo pipefail

SITE_USER="${1:-}"; DOMAIN="${2:-}"; PORT="${3:-3000}"
say()  { printf '\n\033[1;35m== %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || fail "Run this as root (from the Droplet Console)."
[ -n "$SITE_USER" ] && [ -n "$DOMAIN" ] || fail "Usage: bash scripts/setup-cloudpanel.sh <site-user> <domain> [port]"
id "$SITE_USER" >/dev/null 2>&1 || fail "User $SITE_USER does not exist. Use the Site User shown in CloudPanel."
APP_DIR="/home/$SITE_USER/htdocs/$DOMAIN"
[ -f "$APP_DIR/server.js" ] && [ -f "$APP_DIR/package.json" ] || fail "App files not found in $APP_DIR. Extract the zip there first."
ENV_FILE="$APP_DIR/.env"
SERVICE=inventory

say "1/6 PostgreSQL"
if ! command -v psql >/dev/null 2>&1; then
  apt-get update -y
  DEBIAN_FRONTEND=noninteractive apt-get install -y postgresql
fi
if [ -z "${TEST_NO_SYSTEMD:-}" ]; then systemctl enable --now postgresql >/dev/null; fi
su postgres -c "psql -qtAc 'SELECT 1'" >/dev/null 2>&1 || fail "PostgreSQL is not running. Try: systemctl restart postgresql"

say "2/6 Database"
get_env() { [ -f "$ENV_FILE" ] && grep -E "^$1=" "$ENV_FILE" | head -1 | cut -d= -f2- || true; }
DB_URL="$(get_env DATABASE_URL)"
if [ -z "$DB_URL" ]; then
  DB_PASS="$(openssl rand -hex 24)"
  su postgres -c "psql -qtAc \"SELECT 1 FROM pg_roles WHERE rolname='inventory'\"" | grep -q 1 \
    && su postgres -c "psql -qc \"ALTER ROLE inventory WITH LOGIN PASSWORD '$DB_PASS'\"" \
    || su postgres -c "psql -qc \"CREATE ROLE inventory WITH LOGIN PASSWORD '$DB_PASS'\""
  su postgres -c "psql -qtAc \"SELECT 1 FROM pg_database WHERE datname='inventory'\"" | grep -q 1 \
    || su postgres -c "createdb -O inventory inventory"
  DB_URL="postgres://inventory:$DB_PASS@127.0.0.1:5432/inventory"
  echo "Database created."
else
  echo "Database already set up; keeping it."
fi

say "3/6 Admin account"
ADMIN_USER="$(get_env ADMIN_USERNAME)"; ADMIN_PASS="$(get_env ADMIN_PASSWORD)"; AKEY="$(get_env ANTHROPIC_API_KEY)"
if [ ! -f "$ENV_FILE" ]; then
  read -r -p "Admin username (e.g. admin): " ADMIN_USER
  while :; do
    read -r -s -p "Admin password (8+ characters, hidden while typing): " ADMIN_PASS; echo
    [ "${#ADMIN_PASS}" -ge 8 ] && break; echo "Too short, try again."
  done
  read -r -s -p "Anthropic API key for reading stocktake photos (optional, press Enter to skip): " AKEY; echo
fi
umask 077
cat > "$ENV_FILE" <<ENV
PORT=$PORT
DATABASE_URL=$DB_URL
ADMIN_USERNAME=$ADMIN_USER
ADMIN_PASSWORD=$ADMIN_PASS
ANTHROPIC_API_KEY=$AKEY
ENV
chown -R "$SITE_USER:$SITE_USER" "$APP_DIR"
chmod 600 "$ENV_FILE"

say "4/6 Node.js"
NODE_BIN=""
for c in "/home/$SITE_USER/.nvm/versions/node/"*/bin/node; do [ -x "$c" ] && NODE_BIN="$c"; done
[ -z "$NODE_BIN" ] && NODE_BIN="$(su - "$SITE_USER" -c 'command -v node' 2>/dev/null || true)"
[ -z "$NODE_BIN" ] && NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || fail "Node.js not found. Create the site in CloudPanel as a Node.js site with Node 22."
NODE_MAJOR="$("$NODE_BIN" -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 20 ] || fail "Node $NODE_MAJOR is too old. Choose Node 22 in the site settings in CloudPanel."
NPM_BIN="$(dirname "$NODE_BIN")/npm"
echo "Node: $NODE_BIN (v$("$NODE_BIN" -v))"

say "5/6 Installing packages"
su "$SITE_USER" -s /bin/bash -c "cd '$APP_DIR' && PATH='$(dirname "$NODE_BIN")':\$PATH '$NPM_BIN' ci --omit=dev --no-audit --no-fund"

say "6/6 Starting the app as a service"
if [ -z "${TEST_NO_SYSTEMD:-}" ]; then
  cat > /etc/systemd/system/$SERVICE.service <<UNIT
[Unit]
Description=Inventory app ($DOMAIN)
After=network.target postgresql.service
Requires=postgresql.service

[Service]
User=$SITE_USER
WorkingDirectory=$APP_DIR
ExecStart=$NODE_BIN --env-file=$ENV_FILE server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
UNIT
  systemctl daemon-reload
  systemctl enable "$SERVICE" >/dev/null
  systemctl restart "$SERVICE"
else
  su "$SITE_USER" -s /bin/bash -c "cd '$APP_DIR' && nohup '$NODE_BIN' --env-file='$ENV_FILE' server.js > app.log 2>&1 &"
fi

ok=""
for i in $(seq 1 30); do
  if curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1; then ok=1; break; fi
  sleep 1
done
[ -n "$ok" ] || fail "The app did not start. See why with: journalctl -u $SERVICE -n 50 --no-pager"

# The admin password is only needed for the first start: remove it from the file.
if su postgres -c "psql -d inventory -qtAc 'SELECT count(*) FROM users'" 2>/dev/null | grep -qv '^0$'; then
  sed -i 's/^ADMIN_PASSWORD=.*/ADMIN_PASSWORD=/' "$ENV_FILE"
fi

say "Done! The app is running on port $PORT"
echo "Next: in CloudPanel, issue a Let's Encrypt certificate for the site, then open https://$DOMAIN"
