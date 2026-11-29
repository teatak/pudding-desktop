#!/usr/bin/env bash
set -euo pipefail

if [[ $# -ne 1 ]] || [[ "$1" != "arm64" && "$1" != "x64" ]]; then
  echo "usage: $0 <arm64|x64>" >&2
  exit 2
fi
if [[ "${PUDDING_PACKAGING_PIPELINE:-}" != "1" ]]; then
  echo "run the runtime build through make desktop-bundle." >&2
  exit 1
fi
if [[ "$(uname -s)" != "Darwin" ]]; then
  echo "desktop runtimes can only be built on macOS." >&2
  exit 1
fi

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
ARCH="$1"
SWIFT_ARCH="$ARCH"
if [[ "$ARCH" == "x64" ]]; then
  SWIFT_ARCH="x86_64"
fi

OUT_DIR="$ROOT/dist/runtime/$ARCH"
LANGUAGE_SERVER_DIR="$OUT_DIR/language-servers"
DAEMON_PATH="$OUT_DIR/puddingd"
COMPUTER_USE_HELPER_APP="$OUT_DIR/Pudding Computer Use.app"
COMPUTER_USE_HELPER_PATH="$COMPUTER_USE_HELPER_APP/Contents/MacOS/PuddingComputerUseHelper"
COMPUTER_USE_HELPER_BUILD_DIR="$ROOT/dist/build/computer-use-helper-$ARCH"

cd "$ROOT"
rm -rf "$OUT_DIR"
mkdir -p "$OUT_DIR"

CORE_ROOT="$(node "$ROOT/scripts/core-dependency.cjs" path --release)"
bash "$CORE_ROOT/scripts/build-runtime.sh" "$ARCH" "$OUT_DIR"

rm -rf "$COMPUTER_USE_HELPER_BUILD_DIR"
swift build \
  --package-path "$ROOT/native/macos/computer-use-helper" \
  --scratch-path "$COMPUTER_USE_HELPER_BUILD_DIR" \
  --configuration release \
  --arch "$SWIFT_ARCH"
COMPUTER_USE_HELPER_BIN_DIR=$(swift build \
  --package-path "$ROOT/native/macos/computer-use-helper" \
  --scratch-path "$COMPUTER_USE_HELPER_BUILD_DIR" \
  --configuration release \
  --arch "$SWIFT_ARCH" \
  --show-bin-path)
bash "$ROOT/packaging/macos/create-computer-use-app.sh" \
  "$COMPUTER_USE_HELPER_BIN_DIR/PuddingComputerUseHelper" \
  "$COMPUTER_USE_HELPER_APP" \
  com.teatak.pudding.computer-use-helper \
  "Pudding Computer Use"


expected_arch="$ARCH"
if [[ "$ARCH" == "x64" ]]; then
  expected_arch="x86_64"
fi
for binary in "$DAEMON_PATH" "$COMPUTER_USE_HELPER_PATH" "$LANGUAGE_SERVER_DIR/gopls"; do
  if ! lipo -archs "$binary" | grep -qw "$expected_arch"; then
    echo "runtime binary has the wrong architecture: $binary" >&2
    exit 1
  fi
done

echo "Prepared Pudding desktop runtime: arch=$ARCH output=$OUT_DIR"
