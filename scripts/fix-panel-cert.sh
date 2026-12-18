#!/usr/bin/env bash
# Makes the CloudPanel admin page (https://IP:8443) use the server's trusted Let's Encrypt IP
# certificate (the one the collection site renews), so the browser stops saying "Not Secure".
# CloudPanel runs its own nginx from /home/clp/services/nginx. This command:
#   - copies the certificate where that nginx can read it, and points the 8443 page at the copy,
#   - adds a small timer that copies the certificate again whenever it is renewed,
#   - checks everything and puts the old setting back if anything fails.
# Run as root:  bash <app folder>/scripts/fix-panel-cert.sh
# A CloudPanel update may put its own certificate back; then run this again.
set -euo pipefail
CERT_DIR="${CERT_DIR:-/etc/letsencrypt/live/orchem-collection-ip}"
CLP_DIR="${CLP_DIR:-/home/clp/services/nginx}"
CLP_CONF="$CLP_DIR/nginx.conf"
COPY_DIR="$CLP_DIR/ssl-ip"
PANEL_PORT="${PANEL_PORT:-8443}"
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail "Run this as root."
[ -f "$CERT_DIR/fullchain.pem" ] && [ -f "$CERT_DIR/privkey.pem" ] || fail "The IP certificate was not found in $CERT_DIR. Nothing changed."
[ -f "$CLP_CONF" ] || fail "CloudPanel's own nginx setting was not found in $CLP_DIR. Nothing changed."
master_pid() { pgrep -f "nginx: master process.*-c $CLP_CONF" | head -1 || true; }
PID="$(master_pid)"; [ -n "$PID" ] || fail "CloudPanel's nginx is not running. Nothing changed."
MUSER="$(ps -o user= -p "$PID" | tr -d ' ')"
F="$(grep -rlE "listen[^;]*\b$PANEL_PORT\b" "$CLP_DIR" --include='*.conf' 2>/dev/null | head -1 || true)"
[ -n "$F" ] || fail "Could not find the CloudPanel admin page setting. Nothing changed."
echo "CloudPanel admin setting: $F (nginx runs as $MUSER)"

# 1. A copy of the certificate that CloudPanel's nginx can read, kept fresh by a timer.
cat > /usr/local/bin/clp-panel-cert-sync <<SYNC
#!/bin/sh
# Copies the renewed IP certificate for the CloudPanel admin page and reloads its nginx.
set -e
SRC=$CERT_DIR; DST=$COPY_DIR; U=$MUSER
mkdir -p "\$DST"; chown "\$U:\$U" "\$DST"; chmod 750 "\$DST"
if cmp -s "\$SRC/fullchain.pem" "\$DST/fullchain.pem" && cmp -s "\$SRC/privkey.pem" "\$DST/privkey.pem"; then exit 0; fi
install -o "\$U" -g "\$U" -m 644 "\$SRC/fullchain.pem" "\$DST/fullchain.pem"
install -o "\$U" -g "\$U" -m 600 "\$SRC/privkey.pem" "\$DST/privkey.pem"
P=\$(pgrep -f "nginx: master process.*-c $CLP_CONF" | head -1 || true)
[ -n "\$P" ] && kill -HUP "\$P" || true
echo "CloudPanel admin certificate updated."
SYNC
chmod 755 /usr/local/bin/clp-panel-cert-sync
/usr/local/bin/clp-panel-cert-sync >/dev/null

# 2. Point the 8443 page at the copy (only inside the server block that listens on 8443).
BACKUP="/root/$(basename "$F").before-cert-fix"
[ -f "$BACKUP" ] || cp "$F" "$BACKUP"
python3 - "$F" "$COPY_DIR" "$PANEL_PORT" <<'PY'
import re, sys
path, d, port = sys.argv[1], sys.argv[2], sys.argv[3]
s = open(path).read()
out, i, changed = [], 0, 0
for m in re.finditer(r'\bserver\s*\{', s):
    if m.start() < i:
        continue
    depth, j = 0, m.end() - 1
    while j < len(s):
        if s[j] == '{': depth += 1
        elif s[j] == '}':
            depth -= 1
            if depth == 0: break
        j += 1
    block = s[m.start():j + 1]
    if re.search(r'listen[^;]*\b' + port + r'\b', block):
        new, n1 = re.subn(r'ssl_certificate\s+[^;]+;', f'ssl_certificate {d}/fullchain.pem;', block)
        new, n2 = re.subn(r'ssl_certificate_key\s+[^;]+;', f'ssl_certificate_key {d}/privkey.pem;', new)
        if n1 == 0 and n2 == 0:
            new = re.sub(r'(listen[^;]*\b' + port + r'\b[^;]*;)', r'\1\n    ssl_certificate ' + d + '/fullchain.pem;\n    ssl_certificate_key ' + d + '/privkey.pem;', new, count=1)
        changed += 1
        out.append(s[i:m.start()]); out.append(new); i = j + 1
out.append(s[i:])
if not changed:
    sys.exit(2)
open(path, 'w').write(''.join(out))
PY
restore() {
  cp "$BACKUP" "$F"; P="$(master_pid)"; [ -n "$P" ] && kill -HUP "$P" || true
  fail "$1 The old setting is back."
}
/usr/sbin/nginx -t -c "$CLP_CONF" >/dev/null 2>&1 || restore "CloudPanel's nginx did not accept the change."
kill -HUP "$(master_pid)" || restore "CloudPanel's nginx did not reload."
sleep 2
ISSUER="$(echo | openssl s_client -connect 127.0.0.1:$PANEL_PORT 2>/dev/null | openssl x509 -noout -issuer 2>/dev/null || true)"
CODE="$(curl -sk -o /dev/null -w '%{http_code}' "https://127.0.0.1:$PANEL_PORT/" || true)"
case "$CODE" in 000|5??) restore "The admin page stopped answering (HTTP $CODE).";; esac
echo "$ISSUER" | grep -qi "let's encrypt" || restore "The admin page is not using the trusted certificate."

# 3. Keep the copy fresh: check every 6 hours (the IP certificate renews every few days).
if [ -z "${TEST_MODE:-}" ]; then
  printf '[Unit]\nDescription=Copy the renewed IP certificate to the CloudPanel admin page\n[Service]\nType=oneshot\nExecStart=/usr/local/bin/clp-panel-cert-sync\n' > /etc/systemd/system/clp-panel-cert.service
  printf '[Unit]\nDescription=Check the CloudPanel admin certificate every 6 hours\n[Timer]\nOnBootSec=5min\nOnUnitActiveSec=6h\n[Install]\nWantedBy=timers.target\n' > /etc/systemd/system/clp-panel-cert.timer
  systemctl daemon-reload && systemctl enable --now clp-panel-cert.timer >/dev/null
fi
echo "DONE: the CloudPanel admin page now uses the trusted certificate. Close the tab and open https://159.65.127.117:$PANEL_PORT again."
