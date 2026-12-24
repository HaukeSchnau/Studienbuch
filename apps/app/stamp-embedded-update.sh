#!/usr/bin/env bash
# Restamps an embedded update's manifest after a fresh bundle was swapped into a built app:
#
#   apps/app/stamp-embedded-update.sh <app.manifest>
#
# The manifest is assets/app.manifest in an APK and EXUpdates.bundle/app.manifest in an iOS .app.
# expo-updates launches the newest update it knows, so the manifest gets a new id and a time a century
# ahead: no update the server publishes later replaces the swapped bundle. Installing a regular build
# over it is safe, because expo-updates never launches another binary's embedded update.
set -euo pipefail
[ $# -eq 1 ] || { sed -n '4p' "$0" | sed 's/^#  *//' >&2; exit 2; }

python3 - "$1" <<'PY'
import json, sys, time, uuid
path = sys.argv[1]
manifest = json.load(open(path))
manifest.update(id=str(uuid.uuid4()), commitTime=int((time.time() + 100 * 365 * 86400) * 1000))
json.dump(manifest, open(path, "w"))
PY
