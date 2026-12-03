#!/usr/bin/env bash
# Run this on the already configured office Ubuntu host, never on employee computers.
set -Eeuo pipefail
umask 077
if [ "$(id -u)" -ne 0 ]; then
  echo 'Run: sudo bash connect-office.sh'
  exit 1
fi
bundle_dir="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
python_bin=/opt/nexsearch/venv/bin/python
if [ ! -x "$python_bin" ]; then
  echo 'Existing NexSearch office host not found at /opt/nexsearch. Nothing changed.'
  exit 1
fi
exec 9>/run/lock/nexsearch-office-connect.lock
flock -w 15 9
private_dir="$(mktemp -d /var/tmp/nexsearch-office-connect.XXXXXXXX)"
trap 'rm -rf -- "$private_dir"' EXIT
"$python_bin" "$bundle_dir/envelope.py" --envelope "$bundle_dir/office-tunnel.signed.json" \
  --output "$private_dir"
if [ -n "${NEXSEARCH_OFFICE_EXPECTED_PROFILE:-}" ]; then
  "$python_bin" - "$NEXSEARCH_OFFICE_EXPECTED_PROFILE" "$private_dir/internet-access.json" <<'PY'
import json
import sys
from pathlib import Path

expected, bundled = (json.loads(Path(path).read_text(encoding="utf-8")) for path in sys.argv[1:])
if bundled != expected:
    raise SystemExit("Профиль офисного туннеля не совпадает с профилем обновления.")
PY
fi
cp -- "$bundle_dir/frp_0.71.1_linux_amd64.tar.gz" "$private_dir/"
result=0
if [ -f "$private_dir/assistant-relay.json" ]; then
  "$python_bin" "$bundle_dir/setup-assistant.py" "$private_dir/assistant-relay.json" \
    "$private_dir/internet-access.json" || result=1
  if "$python_bin" "$bundle_dir/setup-assistant.py" --https "$private_dir/internet-access.json"; then
    fallback=nexsearch-tunnel-office.service
    if systemctl is-enabled --quiet "$fallback" || systemctl is-active --quiet "$fallback"; then
      systemctl disable --now "$fallback" || result=1
    fi
  else
    result=1
  fi
else
  bash "$private_dir/connect-office.sh" "$@" || result=1
fi
exit "$result"
