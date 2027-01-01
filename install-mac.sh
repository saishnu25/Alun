#!/bin/sh
# Installs the newest Alun on a Mac without the "unidentified developer" warning.
#   curl -fsSL https://github.com/saishnu25/Alun/releases/latest/download/install-mac.sh | sh
# macOS only puts that warning on files that a web browser downloaded. curl does not, so the app that this
# unpacks opens normally. Alun is not signed with an Apple developer certificate.
set -e
REPO=saishnu25/Alun
BASE="https://github.com/$REPO/releases/latest/download"

# Apple Silicon only. uname -m says x86_64 under Rosetta too, so ask the hardware.
if [ "$(sysctl -n hw.optional.arm64 2>/dev/null)" != 1 ]; then
  echo "Alun needs a Mac with Apple Silicon (M1 or newer)." >&2; exit 1
fi
if [ "$(sw_vers -productVersion | cut -d. -f1)" -lt 13 ]; then
  echo "Alun needs macOS 13 or newer." >&2; exit 1
fi
ARCH=arm64

TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "Finding the newest Alun..."
curl -fsSL "$BASE/mac-update.json" -o "$TMP/manifest.json"
VERSION=$(sed -n 's/.*"version": *"\([^"]*\)".*/\1/p' "$TMP/manifest.json" | head -1)
NAME="Alun-$VERSION-mac-$ARCH.zip"
SUM=$(grep -A3 "\"$NAME\"" "$TMP/manifest.json" | sed -n 's/.*"sha512": *"\([^"]*\)".*/\1/p' | head -1)
[ -n "$VERSION" ] && [ -n "$SUM" ] || { echo "Could not read the release information." >&2; exit 1; }

echo "Downloading Alun $VERSION ($ARCH)..."
curl -fSL --progress-bar "https://github.com/$REPO/releases/download/v$VERSION/$NAME" -o "$TMP/$NAME"
GOT=$(openssl dgst -sha512 -binary "$TMP/$NAME" | openssl base64 -A)
[ "$GOT" = "$SUM" ] || { echo "The download did not match its checksum. Nothing was installed." >&2; exit 1; }

DEST=/Applications
[ -w "$DEST" ] || { DEST="$HOME/Applications"; mkdir -p "$DEST"; }

osascript -e 'tell application "Alun" to quit' >/dev/null 2>&1 || true
sleep 1
rm -rf "$DEST/Alun.app"
/usr/bin/ditto -x -k "$TMP/$NAME" "$DEST"
/usr/bin/xattr -cr "$DEST/Alun.app" 2>/dev/null || true

echo "Installed Alun $VERSION in $DEST. Please report problems at https://github.com/$REPO/issues."
open "$DEST/Alun.app"
