#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
export GOWORK=off GOPROXY=off GOTOOLCHAIN=local
scope="${1:-basic}"
case "$scope" in
  basic|--browser|--full) ;;
  *) echo 'Usage: bash scripts/test.sh [--browser|--full]' >&2; exit 2 ;;
esac
python3 scripts/build.py --check
node tests/engine31.cjs
(cd bridge && go vet ./... && go test -count=1 ./...)
if [[ "$scope" == basic ]]; then exit 0; fi
export CHROME_BIN="${CHROME_BIN:-/usr/bin/google-chrome}"
[[ -x "$CHROME_BIN" ]] || { echo 'Set CHROME_BIN to a Chrome executable.' >&2; exit 1; }
node -e "require('playwright-core')"
python3 scripts/build.py
python3 -B tests/native-bundle.py
(cd bridge && FL_EMBEDDED=1 go test -race -count=1 ./...)
node tests/native-ui.cjs
MAC31_BUNDLE=1 node tests/mac31.cjs
node tests/plugin-ready.cjs
node tests/plugin31.cjs
if [[ "$scope" == --full ]]; then
  [[ $(uname -sm) == "Linux x86_64" ]] || { echo 'The integration host requires Linux x86_64.' >&2; exit 1; }
  python3 tests/personal.py
fi
