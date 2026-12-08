#!/usr/bin/env bash
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
command -v node >/dev/null 2>&1 || { echo "Node.js 18+ is required." >&2; exit 1; }
exec node "$root/scripts/install.mjs" "$@"
