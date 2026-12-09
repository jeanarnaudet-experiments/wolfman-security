#!/usr/bin/env bash
# Build Wolfman Security and add it to the application menu.
#
#   scripts/install-launcher.sh             build (release) and install / update
#   scripts/install-launcher.sh --no-build  install what is already built
#   scripts/install-launcher.sh --uninstall remove the app, its admin helper and menu entry
#
# The app itself is installed for you only (~/.local, no password needed). Its small admin helper,
# which "Show Everything" runs, goes to /usr/local/libexec/wolfman-security and must belong to root
# so nothing else can replace it: that one step asks for your password (sudo).
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
BIN_DIR="$HOME/.local/bin"
BIN="$BIN_DIR/wolfman-security"
APPS="$HOME/.local/share/applications"
DESKTOP="$APPS/com.wolfman.security.desktop"
ICONS="$HOME/.local/share/icons/hicolor"
SIZES=(32 48 64 128 256 512)
HELPER_DIR=/usr/local/libexec/wolfman-security
HELPER="$HELPER_DIR/wolfman-security-helper"
POLICY=/usr/share/polkit-1/actions/com.wolfman.security.policy

refresh_caches() {
  command -v update-desktop-database >/dev/null && update-desktop-database "$APPS" 2>/dev/null || true
  if command -v gtk-update-icon-cache >/dev/null && [ -f "$ICONS/index.theme" ]; then
    gtk-update-icon-cache -q -t "$ICONS" 2>/dev/null || true
  fi
}

if [ "${1:-}" = "--uninstall" ]; then
  rm -f "$BIN" "$DESKTOP"
  for s in "${SIZES[@]}"; do rm -f "$ICONS/${s}x${s}/apps/wolfman-security.png"; done
  rm -f "$ICONS/scalable/apps/wolfman-security.svg"
  refresh_caches
  if [ -e "$HELPER" ] || [ -e "$POLICY" ]; then
    echo "Removing the admin helper (asks for your password)…"
    sudo rm -f "$HELPER" "$POLICY"
    sudo rmdir "$HELPER_DIR" 2>/dev/null || true
  fi
  echo "Removed Wolfman Security."
  exit 0
fi

if [ "${1:-}" != "--no-build" ]; then
  echo "Building the release version (this takes a few minutes)…"
  (cd "$ROOT" && npm run tauri build -- --no-bundle)
fi

BUILT="$ROOT/src-tauri/target/release/wolfman-security"
BUILT_HELPER="$ROOT/src-tauri/target/release/wolfman-security-helper"
[ -x "$BUILT" ] && [ -x "$BUILT_HELPER" ] || { echo "No release build in $ROOT/src-tauri/target/release. Run without --no-build." >&2; exit 1; }

# App: copy next to it, then rename, so a running copy is never half-overwritten.
mkdir -p "$BIN_DIR"
install -m 755 "$BUILT" "$BIN.new"
mv -f "$BIN.new" "$BIN"

# Icons
for s in "${SIZES[@]}"; do
  mkdir -p "$ICONS/${s}x${s}/apps"
  if [ "$s" = 512 ]; then
    cp "$ROOT/src-tauri/icons/icon.png" "$ICONS/${s}x${s}/apps/wolfman-security.png"
  else
    convert "$ROOT/src-tauri/icons/icon.png" -resize "${s}x${s}" "$ICONS/${s}x${s}/apps/wolfman-security.png"
  fi
done
mkdir -p "$ICONS/scalable/apps"
cp "$ROOT/assets/icon.svg" "$ICONS/scalable/apps/wolfman-security.svg"

# Menu entry
mkdir -p "$APPS"
cat > "$DESKTOP" <<DESKTOP_EOF
[Desktop Entry]
Type=Application
Version=1.0
Name=Wolfman Security
GenericName=Network Monitor
Comment=See what your computer says to the network, in plain words
Exec=$BIN
Icon=wolfman-security
Terminal=false
Categories=System;Security;Monitor;
Keywords=security;network;firewall;ports;connections;
StartupNotify=true
StartupWMClass=Wolfman-security
DESKTOP_EOF
command -v desktop-file-validate >/dev/null && desktop-file-validate "$DESKTOP"
refresh_caches

# Admin helper (root-owned, read-only) and its password-prompt description
if ! cmp -s "$BUILT_HELPER" "$HELPER" 2>/dev/null || ! cmp -s "$ROOT/packaging/com.wolfman.security.policy" "$POLICY" 2>/dev/null; then
  echo
  echo "Installing the admin helper used by \"Show Everything\". This needs your password once."
  sudo install -d -o root -g root -m 755 "$HELPER_DIR"
  sudo install -o root -g root -m 755 "$BUILT_HELPER" "$HELPER"
  sudo install -o root -g root -m 644 "$ROOT/packaging/com.wolfman.security.policy" "$POLICY"
fi

echo "Installed. Find “Wolfman Security” in the application menu (or run $BIN)."
