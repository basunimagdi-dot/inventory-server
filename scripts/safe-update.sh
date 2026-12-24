#!/usr/bin/env bash
# One time, as root: replaces the old automatic updater with the safe one (scripts/inventory-update.sh).
#   curl -fsSL https://raw.githubusercontent.com/basunimagdi-dot/inventory-server/main/scripts/safe-update.sh | bash
# Checks everything first. Changes one file, /usr/local/bin/inventory-update, and keeps the old one in /root.
# Doesn't touch the data, the settings, the web server, CloudPanel or any other site. Safe to run again.
main() {
  set -uo pipefail
  local src="${SOURCE:-https://raw.githubusercontent.com/basunimagdi-dot/inventory-server/main/scripts/inventory-update.sh}"
  local bin=/usr/local/bin/inventory-update old=/root/inventory-update.before-safe-update k
  say() { printf '\n  %s\n  %s\n' "$1" "$2"; }
  no() { say "ERROR: $1 Nothing changed." "ما اتركّبش: $2 مفيش حاجة اتغيّرت."; exit 1; }

  [ "$(id -u)" = 0 ] || no "Run this as root." "لازم يتشغّل من حساب root."
  [ -f "$bin" ] && [ -f /etc/systemd/system/inventory-update.service ] || no "The inventory app's automatic update was not found on this server." "التحديث التلقائي لبرنامج المخازن مش موجود على السيرفر ده."

  t="$(mktemp)" || no "The disk may be full." "ممكن المساحة على السيرفر خلصت."
  trap 'rm -f -- "${t:?}"' EXIT # not a local name: it runs after main is over
  curl -fsSL --retry 3 -m 60 "$src" -o "$t" || no "Could not download from GitHub." "ماقدرناش ننزّل الملف من GitHub. جرّب تاني بعد شوية."
  # The whole file, and not a page that came in its place.
  head -2 "$t" | grep -q '^# inventory-update:' && [ "$(tail -1 "$t")" = '# inventory-update: end of file' ] && bash -n "$t" 2>/dev/null ||
    no "The downloaded file is not complete." "الملف نزل ناقص. جرّب تاني."
  bash "$t" --check || no "The reason is in the line above." "السبب في السطر اللي فوق."

  if cmp -s "$t" "$bin"; then k=same
  else
    # The old updater may be in the middle of an update right now.
    for _ in $(seq 1 60); do [ "$(systemctl is-active inventory-update.service 2>/dev/null)" = activating ] || break; sleep 5; done
    [ -e "$old" ] || cp -p "$bin" "$old" || no "Could not keep a copy of the old file." "ماقدرناش نحفظ نسخة من الملف القديم."
    install -m 755 "$t" "$bin.new" && mv -f "$bin.new" "$bin" || no "Could not write $bin." "ماقدرناش نكتب الملف."
    k=new
  fi
  "$bin" --adopt || echo "  The packages will be installed again by the next update."

  if [ "$k" = same ]; then say "OK: the safe update was already installed." "تمام: التحديث الآمن متركّب من قبل كده."
  else say "OK: the safe update is installed. The app is running as it was." "تمام: التحديث الآمن اتركّب، والبرنامج شغال زي ما هو."; fi
  if [ "$(systemctl is-active inventory-update.timer 2>/dev/null)" != active ]; then
    say "NOTE: automatic updates are turned off. To turn them on: systemctl enable --now inventory-update.timer" "خد بالك: التحديث التلقائي مقفول. عشان يشتغل اكتب الأمر اللي فوق."
  fi
  echo
}
main "$@" </dev/null
