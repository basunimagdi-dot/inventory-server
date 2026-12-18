#!/usr/bin/env bash
# Turns on reading handwritten stocktake photos by saving an Anthropic API key on the server.
# Run as root:  bash /opt/inventory/app/scripts/set-api-key.sh          (asks for the key, hidden)
#               bash /opt/inventory/app/scripts/set-api-key.sh --remove (turns the feature off)
set -euo pipefail
ENVF=/opt/inventory/.env
[ -f /etc/inventory.conf ] && . /etc/inventory.conf
[ "$(id -u)" = 0 ] || { echo "Run this as root."; exit 1; }
[ -f "$ENVF" ] || { echo "Settings file $ENVF not found. Is the app installed?"; exit 1; }
save() {
  if grep -q '^ANTHROPIC_API_KEY=' "$ENVF"; then sed -i "s#^ANTHROPIC_API_KEY=.*#ANTHROPIC_API_KEY=$1#" "$ENVF"
  else printf 'ANTHROPIC_API_KEY=%s\n' "$1" >> "$ENVF"; fi
  systemctl restart inventory 2>/dev/null || true
}
if [ "${1:-}" = "--remove" ]; then save ""; echo "DONE: photo reading is off."; exit 0; fi
read -r -s -p "Paste the Anthropic API key (it stays hidden), then press Enter: " KEY; echo
KEY="$(printf '%s' "$KEY" | tr -d '[:space:]')"
case "$KEY" in
  "") echo "Nothing was entered. Nothing changed."; exit 1;;
  sk-ant-*) ;;
  *) echo "That does not look like an Anthropic API key (it starts with sk-ant-). Nothing changed."; exit 1;;
esac
case "$KEY" in *[!A-Za-z0-9_-]*) echo "The key has unexpected characters. Copy it again. Nothing changed."; exit 1;; esac
CODE="$(curl -s -o /dev/null -w '%{http_code}' -m 20 https://api.anthropic.com/v1/models -H "x-api-key: $KEY" -H "anthropic-version: 2023-06-01" || true)"
case "$CODE" in
  200) ;;
  401|403) echo "Anthropic did not accept this key (HTTP $CODE). Check you copied the whole key. Nothing changed."; exit 1;;
  *) echo "Could not check the key with Anthropic (HTTP $CODE). Try again in a minute. Nothing changed."; exit 1;;
esac
save "$KEY"
echo "DONE: photo reading is on. Reload the app page."
