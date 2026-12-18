#!/usr/bin/env bash
# Makes the CloudPanel admin page (https://IP:8443) use the server's trusted Let's Encrypt
# IP certificate (the one the collection site renews), so the browser stops saying "Not Secure".
# Run as root:  bash <app folder>/scripts/fix-panel-cert.sh
# Safe: it keeps a copy of the setting, checks nginx, and puts the old one back if anything fails.
# A CloudPanel update may put its own certificate back; then run this again.
set -euo pipefail
CERT_DIR="${CERT_DIR:-/etc/letsencrypt/live/orchem-collection-ip}"
NGINX_DIR="${NGINX_DIR:-/etc/nginx}"
fail() { printf '\n\033[1;31mError: %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail "Run this as root."
[ -f "$CERT_DIR/fullchain.pem" ] && [ -f "$CERT_DIR/privkey.pem" ] || fail "The IP certificate was not found in $CERT_DIR. Nothing changed."
F="$(grep -rlE 'listen[^;]*8443' "$NGINX_DIR" 2>/dev/null | head -1 || true)"
[ -n "$F" ] || fail "Could not find the CloudPanel admin page setting. Nothing changed."
echo "CloudPanel admin setting: $F"
BACKUP="/root/$(basename "$F").before-cert-fix"
[ -f "$BACKUP" ] || cp "$F" "$BACKUP"
cp "$F" "$F.tmp-cert-fix"
python3 - "$F.tmp-cert-fix" "$CERT_DIR" <<'PY'
import re, sys
path, d = sys.argv[1], sys.argv[2]
s = open(path).read()
# Find each "server { ... }" block (brace matching) and change only the one that listens on 8443.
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
    if re.search(r'listen[^;]*\b8443\b', block):
        new, n1 = re.subn(r'ssl_certificate\s+[^;]+;', f'ssl_certificate {d}/fullchain.pem;', block)
        new, n2 = re.subn(r'ssl_certificate_key\s+[^;]+;', f'ssl_certificate_key {d}/privkey.pem;', new)
        if n1 == 0 and n2 == 0:
            new = re.sub(r'(listen[^;]*\b8443\b[^;]*;)', r'\1\n    ssl_certificate ' + d + '/fullchain.pem;\n    ssl_certificate_key ' + d + '/privkey.pem;', new, count=1)
        changed += 1
        out.append(s[i:m.start()]); out.append(new); i = j + 1
out.append(s[i:])
if not changed:
    sys.exit(2)
open(path, 'w').write(''.join(out))
PY
mv "$F.tmp-cert-fix" "$F"
restore() { cp "$BACKUP" "$F"; [ -n "${TEST_MODE:-}" ] || { nginx -t >/dev/null 2>&1 && systemctl reload nginx; }; fail "$1 The old setting is back."; }
if [ -z "${TEST_MODE:-}" ]; then
  nginx -t >/dev/null 2>&1 || restore "nginx did not accept the change."
  systemctl reload nginx || restore "nginx did not reload."
  sleep 1
  ISSUER="$(echo | openssl s_client -connect 127.0.0.1:8443 -servername 127.0.0.1 2>/dev/null | openssl x509 -noout -issuer 2>/dev/null || true)"
  CODE="$(curl -sk -o /dev/null -w '%{http_code}' https://127.0.0.1:8443/ || true)"
  case "$CODE" in 000|5??) restore "The admin page stopped answering (HTTP $CODE).";; esac
  echo "$ISSUER" | grep -qi "let's encrypt" || restore "The admin page is not using the trusted certificate."
fi
echo "DONE: the CloudPanel admin page now uses the trusted certificate. Reload https://159.65.127.117:8443"
