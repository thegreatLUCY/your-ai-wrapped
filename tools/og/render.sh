#!/bin/sh
# Renders tools/og/og.html to docs/media/og.jpg (1200x630) with headless Chrome, at 2x then downscaled.
set -e
cd "$(dirname "$0")/../.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --allow-file-access-from-files \
  --force-device-scale-factor=2 --window-size=1200,630 --virtual-time-budget=3000 \
  --screenshot="$TMP/og.png" "file://$PWD/tools/og/og.html" >/dev/null 2>&1
sips -s format jpeg -s formatOptions 88 -z 630 1200 "$TMP/og.png" --out docs/media/og.jpg >/dev/null
rm -rf "$TMP"
echo "wrote docs/media/og.jpg"
