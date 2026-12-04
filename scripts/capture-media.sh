#!/usr/bin/env bash
# Regenerates docs/media: stills and a short GIF of the golden path. Needs Playwright's browser and ffmpeg.
# Set PW_CHROMIUM_PATH if Playwright cannot find Chromium.
set -euo pipefail
cd "$(dirname "$0")/.."
CAPTURE_MEDIA=1 npx playwright test tests/e2e/zz-media.spec.ts --trace off
ffmpeg -y -loglevel error -framerate 1.4 -i docs/media/.frames/f%03d.png \
  -vf "scale=800:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128[p];[b][p]paletteuse=dither=bayer:bayer_scale=4" \
  docs/media/golden-path.gif
rm -rf docs/media/.frames
ls -la docs/media
