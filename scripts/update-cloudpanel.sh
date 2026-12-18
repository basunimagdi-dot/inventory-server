#!/usr/bin/env bash
# After uploading and extracting a newer version of the code, run as root:
#   bash scripts/update-cloudpanel.sh <site-user> <domain>
set -euo pipefail
SITE_USER="${1:?site user}"; DOMAIN="${2:?domain}"
APP_DIR="/home/$SITE_USER/htdocs/$DOMAIN"
NODE_BIN=""; for c in "/home/$SITE_USER/.nvm/versions/node/"*/bin/node; do [ -x "$c" ] && NODE_BIN="$c"; done
[ -z "$NODE_BIN" ] && NODE_BIN="$(command -v node)"
chown -R "$SITE_USER:$SITE_USER" "$APP_DIR"
su "$SITE_USER" -s /bin/bash -c "cd '$APP_DIR' && PATH='$(dirname "$NODE_BIN")':\$PATH '$(dirname "$NODE_BIN")/npm' ci --omit=dev --no-audit --no-fund"
sed -i "s#^ExecStart=.*#ExecStart=$NODE_BIN --env-file=$APP_DIR/.env server.js#" /etc/systemd/system/inventory.service
systemctl daemon-reload && systemctl restart inventory
sleep 3 && systemctl --no-pager --lines=5 status inventory
