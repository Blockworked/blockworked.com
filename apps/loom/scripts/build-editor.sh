#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
# Keep the host and its matching Wasm together, even in a second checkout.
export LOOM_PUBLIC_DIR="${LOOM_PUBLIC_DIR:-$PWD/public}"
exec bash "${BLOCKLOOM_DIR:-../../../Blockloom}/blockloom-gpui/web/build.sh"
