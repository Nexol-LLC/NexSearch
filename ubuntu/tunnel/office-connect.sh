#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
bundle_dir="$(CDPATH= cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
if [ "$(id -u)" -ne 0 ]; then
  echo 'Run this on the office host with sudo.'
  exit 1
fi
case "${1:-}" in
  '') replacement=() ;;
  --replace-tunnel) replacement=(--replace-tunnel) ;;
  *) echo 'Usage: connect-office.sh [--replace-tunnel]'; exit 2 ;;
esac
archive="$bundle_dir/frp_$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["version"])' "$bundle_dir/frp-release.json")_linux_amd64.tar.gz"
args=(--role office --bundle "$bundle_dir" --install)
if [ -f "$archive" ]; then
  args+=(--archive "$archive")
fi
exec python3 "$bundle_dir/install.py" "${args[@]}" "${replacement[@]}"
