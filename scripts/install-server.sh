#!/usr/bin/env bash
# Installs (or repairs) the inventory app on an Ubuntu/Debian server, with or without CloudPanel.
#   curl -fsSL https://raw.githubusercontent.com/basunimagdi-dot/inventory-server/main/scripts/install-server.sh | bash
# Safe to run again: it keeps the database, the settings and the accounts.
# After this, every change pushed to GitHub reaches the server by itself within about a minute.
set -euo pipefail

REPO_URL="${REPO_URL:-https://github.com/basunimagdi-dot/inventory-server.git}"
BRANCH="${BRANCH:-main}"
APP_USER=inventory; BASE=/opt/inventory; APP=$BASE/app; ENVF=$BASE/.env
NODE_DIR=/opt/node22; PORT=3000
# After the app moves into CloudPanel, this file holds its user and folders.
[ -f /etc/inventory.conf ] && . /etc/inventory.conf
say()  { printf '\n\033[1;35m== %s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }
gen()  { tr -dc 'abcdefghjkmnpqrstuvwxyz23456789' </dev/urandom | head -c "${1:-10}" || true; }
as_app() { runuser -u "$APP_USER" -- "$@"; }
[ "$(id -u)" = 0 ] || fail "Run this as root (the Droplet Console opens as root)."
command -v apt-get >/dev/null || fail "This installer needs Ubuntu or Debian."
export DEBIAN_FRONTEND=noninteractive

say "1/8 System packages"
apt-get update -y -qq
apt-get install -y -qq git curl ca-certificates openssl xz-utils postgresql >/dev/null
[ -n "${TEST_MODE:-}" ] || systemctl enable --now postgresql >/dev/null 2>&1 || true
su postgres -c "psql -qtAc 'SELECT 1'" >/dev/null 2>&1 || fail "PostgreSQL is not running. Try: systemctl restart postgresql"

say "2/8 Node.js 22"
if [ ! -x "$NODE_DIR/bin/node" ]; then
  case "$(uname -m)" in x86_64) A=x64;; aarch64|arm64) A=arm64;; *) fail "Unsupported CPU $(uname -m)";; esac
  SUMS="$(curl -fsSL https://nodejs.org/dist/latest-v22.x/SHASUMS256.txt)"
  F="$(printf '%s\n' "$SUMS" | grep -oE "node-v22\.[0-9.]+-linux-$A\.tar\.xz" | head -1)"
  [ -n "$F" ] || fail "Could not find the Node.js 22 download."
  curl -fsSL "https://nodejs.org/dist/latest-v22.x/$F" -o "/tmp/$F"
  (cd /tmp && printf '%s\n' "$SUMS" | grep " $F\$" | sha256sum -c --quiet -) || fail "Node.js download check failed."
  mkdir -p "$NODE_DIR" && tar -xJf "/tmp/$F" -C "$NODE_DIR" --strip-components=1 && rm -f "/tmp/$F"
fi
NODE="$NODE_DIR/bin/node"; echo "Node $("$NODE" -v)"

say "3/8 App code from GitHub"
if [ "$APP_USER" = inventory ]; then
  id inventory >/dev/null 2>&1 || useradd --system --home-dir "$BASE" --create-home --shell /usr/sbin/nologin inventory
  mkdir -p "$BASE" && chown inventory:inventory "$BASE" && chmod 750 "$BASE"
fi
id "$APP_USER" >/dev/null 2>&1 || fail "User $APP_USER does not exist."
if [ -d "$APP/.git" ]; then
  as_app git -C "$APP" fetch -q origin "$BRANCH" && as_app git -C "$APP" reset -q --hard "origin/$BRANCH"
else
  as_app git clone -q --branch "$BRANCH" "$REPO_URL" "$APP"
fi
echo "Version $(as_app git -C "$APP" log -1 --format='%h %cd' --date=short)"

say "4/8 Database"
getv() { [ -f "$ENVF" ] && grep -E "^$1=" "$ENVF" | head -1 | cut -d= -f2- || true; }
DB_URL="$(getv DATABASE_URL)"
P0="$(getv PORT)"; [ -n "$P0" ] && PORT="$P0"
if [ -z "$DB_URL" ]; then
  P="$(gen 32)"
  if su postgres -c "psql -qtAc \"SELECT 1 FROM pg_roles WHERE rolname='inventory'\"" | grep -q 1; then
    su postgres -c "psql -qc \"ALTER ROLE inventory WITH LOGIN PASSWORD '$P'\""
  else
    su postgres -c "psql -qc \"CREATE ROLE inventory WITH LOGIN PASSWORD '$P'\""
  fi
  su postgres -c "psql -qtAc \"SELECT 1 FROM pg_database WHERE datname='inventory'\"" | grep -q 1 || su postgres -c "createdb -O inventory inventory"
  DB_URL="postgres://inventory:$P@127.0.0.1:5432/inventory"
  echo "Database created."
else
  echo "Database already set up."
fi

say "5/8 Web address"
URL="$(getv PUBLIC_URL)"; HOST="$(getv HOST)"
if [ -z "$URL" ]; then
  IP="${PUBLIC_IP:-}"; [ -n "$IP" ] || IP="$(curl -fsS --max-time 3 http://169.254.169.254/metadata/v1/interfaces/public/0/ipv4/address 2>/dev/null || curl -fsS --max-time 10 https://api.ipify.org)"
  [ -n "$IP" ] || fail "Could not find this server's public IP."
  WEB="$IP.sslip.io"; HOST=0.0.0.0; URL="http://$IP:$PORT"
  if [ -z "${TEST_MODE:-}" ] && command -v clpctl >/dev/null 2>&1; then
    if clpctl site:add:reverse-proxy --domainName="$WEB" --reverseProxyUrl="http://127.0.0.1:$PORT" --siteUser=stock --siteUserPassword="$(gen 20)Aa1!" ; then
      HOST=127.0.0.1; URL="http://$WEB"
      clpctl lets-encrypt:install:certificate --domainName="$WEB" && URL="https://$WEB" || echo "HTTPS certificate not issued yet; the site works over http for now."
    else
      echo "CloudPanel did not accept the site; the app will answer directly on port $PORT."
    fi
  fi
  if [ "$HOST" = 0.0.0.0 ] && command -v ufw >/dev/null 2>&1 && ufw status 2>/dev/null | grep -q "Status: active"; then ufw allow "$PORT/tcp" >/dev/null; fi
fi
echo "Address: $URL"

umask 077
cat > "$ENVF" <<ENV
PORT=$PORT
HOST=$HOST
PUBLIC_URL=$URL
DATABASE_URL=$DB_URL
ANTHROPIC_API_KEY=$(getv ANTHROPIC_API_KEY)
ENV
chown "$APP_USER:$APP_USER" "$ENVF"; chmod 600 "$ENVF"

say "6/8 App packages"
as_app bash -c "cd '$APP' && PATH='$NODE_DIR/bin':\$PATH npm ci --omit=dev --no-audit --no-fund --loglevel=error"

say "7/8 Service and automatic updates from GitHub"
[ -f /etc/inventory.conf ] || printf 'APP_USER=%s\nAPP=%s\nENVF=%s\nNODE_DIR=%s\nBRANCH=%s\n' "$APP_USER" "$APP" "$ENVF" "$NODE_DIR" "$BRANCH" > /etc/inventory.conf
cat > /usr/local/bin/inventory-update <<'UPD'
#!/usr/bin/env bash
# Pulls the newest version from GitHub and restarts the app when something changed.
set -euo pipefail
APP_USER=inventory; APP=/opt/inventory/app; NODE_DIR=/opt/node22; BRANCH=main
[ -f /etc/inventory.conf ] && . /etc/inventory.conf
g() { runuser -u "$APP_USER" -- git -C "$APP" "$@"; }
g fetch -q origin "$BRANCH"
OLD=$(g rev-parse HEAD); NEW=$(g rev-parse "origin/$BRANCH")
[ "$OLD" = "$NEW" ] && exit 0
LOCK=$(g diff --name-only "$OLD" "$NEW" -- package-lock.json)
g reset -q --hard "$NEW"
[ -n "$LOCK" ] && runuser -u "$APP_USER" -- bash -c "cd '$APP' && PATH='$NODE_DIR/bin':\$PATH npm ci --omit=dev --no-audit --no-fund --loglevel=error"
systemctl restart inventory 2>/dev/null || true
echo "Updated ${OLD:0:7} -> ${NEW:0:7}"
UPD
chmod 755 /usr/local/bin/inventory-update
if [ -z "${TEST_MODE:-}" ]; then
  cat > /etc/systemd/system/inventory.service <<UNIT
[Unit]
Description=Inventory app
After=network.target postgresql.service
Requires=postgresql.service

[Service]
User=$APP_USER
WorkingDirectory=$APP
ExecStart=$NODE --env-file=$ENVF server.js
Restart=always
RestartSec=3
Environment=NODE_ENV=production

[Install]
WantedBy=multi-user.target
UNIT
  cat > /etc/systemd/system/inventory-update.service <<UNIT
[Unit]
Description=Inventory app: update from GitHub
[Service]
Type=oneshot
ExecStart=/usr/local/bin/inventory-update
UNIT
  cat > /etc/systemd/system/inventory-update.timer <<UNIT
[Unit]
Description=Inventory app: check GitHub for updates every minute
[Timer]
OnBootSec=2min
OnUnitActiveSec=1min
[Install]
WantedBy=timers.target
UNIT
  systemctl daemon-reload
  systemctl enable --now inventory-update.timer >/dev/null
  systemctl enable inventory >/dev/null
  systemctl restart inventory
else
  as_app bash -c "cd '$APP' && nohup '$NODE' --env-file='$ENVF' server.js > '$(dirname "$ENVF")/app.log' 2>&1 < /dev/null &"
fi
ok=""; for i in $(seq 1 30); do curl -fsS "http://127.0.0.1:$PORT/healthz" >/dev/null 2>&1 && { ok=1; break; }; sleep 1; done
[ -n "$ok" ] || fail "The app did not start. See why with: journalctl -u inventory -n 50 --no-pager"

say "8/8 Accounts"
NEWACC=""
if [ "$(su postgres -c "psql -d inventory -qtAc 'SELECT count(*) FROM users'")" = 0 ]; then
  AP="$(gen 10)"; EP="$(gen 10)"
  as_app bash -c "cd '$APP' && '$NODE' --env-file='$ENVF' scripts/create-user.js admin 'المدير' admin '$AP' && '$NODE' --env-file='$ENVF' scripts/create-user.js esam 'مدير المخازن' wh_manager '$EP'" >/dev/null
  NEWACC=1
else
  echo "Accounts already exist; nothing changed."
fi

printf '\n\033[1;32m====================================================\033[0m\n'
printf '\033[1;32m  The app is running:  %s\033[0m\n' "$URL"
if [ -n "$NEWACC" ]; then
  printf '\n  Manager      user: admin   password: %s\n' "$AP"
  printf '  Warehouses   user: esam    password: %s\n' "$EP"
  printf '\n  Take a photo of this box now. These passwords are not shown again.\n'
  printf '  You can change them from the account menu in the app.\n'
fi
printf '\n  Updates from GitHub install by themselves every minute.\n'
printf '\033[1;32m====================================================\033[0m\n'
