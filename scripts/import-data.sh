#!/usr/bin/env bash
# One-time import of the encrypted data file in deploy/ into the server's database.
# Run as root:  bash <app folder>/scripts/import-data.sh <password>
# It replaces the stored data (items, movements, stocktakes, invoices...) and keeps the user accounts.
set -euo pipefail
KEY="${1:?Usage: import-data.sh <password>}"
APP_USER=inventory; APP=/opt/inventory/app; ENVF=/opt/inventory/.env; NODE_DIR=/opt/node22
[ -f /etc/inventory.conf ] && . /etc/inventory.conf
NODE="$NODE_DIR/bin/node"
F="$(ls -1 "$APP"/deploy/*.json.gz.enc 2>/dev/null | tail -1 || true)"
[ -n "$F" ] || { echo "No data file found. Wait a minute and try again."; exit 1; }
TMP="$(dirname "$ENVF")/import.json"
umask 077
if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in "$F" -pass "pass:$KEY" 2>/dev/null | gunzip > "$TMP" 2>/dev/null; then
  rm -f "$TMP"; echo "Wrong password or damaged file. Nothing changed."; exit 1
fi
chown "$APP_USER:$APP_USER" "$TMP"
runuser -u "$APP_USER" -- bash -c "cd '$APP' && '$NODE' --env-file='$ENVF' scripts/import.js '$TMP' --replace"
rm -f "$TMP"
systemctl restart inventory 2>/dev/null || true
echo "DONE: data imported. Reload the app page."
