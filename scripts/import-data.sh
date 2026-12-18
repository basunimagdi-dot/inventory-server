#!/usr/bin/env bash
# One-time import of the encrypted data file in deploy/ into the server's database.
# Run as root:  bash /opt/inventory/app/scripts/import-data.sh <password>
# It replaces the stored data (items, movements, stocktakes, invoices...) and keeps the user accounts.
set -euo pipefail
KEY="${1:?Usage: import-data.sh <password>}"
APP=/opt/inventory/app; ENVF=/opt/inventory/.env; NODE=/opt/node22/bin/node
F="$(ls -1 "$APP"/deploy/*.json.gz.enc 2>/dev/null | tail -1)"
[ -n "$F" ] || { echo "No data file found. Wait a minute and try again."; exit 1; }
TMP=/opt/inventory/import.json
umask 077
if ! openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -in "$F" -pass "pass:$KEY" 2>/dev/null | gunzip > "$TMP" 2>/dev/null; then
  rm -f "$TMP"; echo "Wrong password or damaged file. Nothing changed."; exit 1
fi
chown inventory:inventory "$TMP"
runuser -u inventory -- bash -c "cd '$APP' && '$NODE' --env-file='$ENVF' scripts/import.js '$TMP' --replace"
rm -f "$TMP"
systemctl restart inventory 2>/dev/null || true
echo "DONE: data imported. Reload the app page."
