#!/usr/bin/env bash
# Regenerates docs/media: stills and a short GIF of the golden path. Needs Playwright's browser and ffmpeg.
# Set PW_CHROMIUM_PATH if Playwright cannot find Chromium.
set -euo pipefail
cd "$(dirname "$0")/.."
CAPTURE_MEDIA=1 npx playwright test tests/e2e/zz-media.spec.ts -g "golden path" --trace off
# Overview, reports and admin stills need example data, so they run against a server with preloading on.
PORT=3199
ALLOW_MEMORY_STORE=1 SESSION_SECRET=media-secret-media-secret-media-secret-1 DEMO_PRELOAD=1 \
  npx next start -p $PORT >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for _ in $(seq 1 60); do curl -sf "http://127.0.0.1:$PORT" >/dev/null && break; sleep 1; done
CAPTURE_MEDIA=1 MEDIA_PRELOADED=1 PLAYWRIGHT_BASE_URL="http://127.0.0.1:$PORT" \
  npx playwright test tests/e2e/zz-media.spec.ts -g "overview" --trace off
ffmpeg -y -loglevel error -framerate 1.4 -i docs/media/.frames/f%03d.png \
  -vf "scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" \
  docs/media/golden-path.gif
rm -rf docs/media/.frames
ls -la docs/media
