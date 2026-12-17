#!/bin/sh
set -eu
cd "$(dirname "$0")"
if [ ! -d node_modules ]; then
  npm ci --ignore-scripts --no-fund --no-audit
fi
exec npm run demo
