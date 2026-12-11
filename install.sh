#!/usr/bin/env bash
# Nova Browser installer for macOS and Linux. Nothing else needs to be installed first.
#
#   curl -fsSL https://raw.githubusercontent.com/Themoat-AI/Web-browser/claude/quirky-wozniak-89e3qq/install.sh | bash
#
# Puts Nova in ~/nova-browser (or $NOVA_DIR) and adds a `nova` command.
# Run it again (or `nova update`) to update.
set -euo pipefail

OWNER_REPO="Themoat-AI/Web-browser"
BRANCH="claude/quirky-wozniak-89e3qq"
DIR="${NOVA_DIR:-$HOME/nova-browser}"
BIN="$HOME/.local/bin"
OS="$(uname -s)"

say() { printf '\033[1;35m==>\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }
fetch() { curl -fL --retry 3 --progress-bar -o "$2" "$1" || fail "Download failed: $1 (check your internet connection)"; }

case "$OS" in
  Darwin) PLAT=darwin ;;
  Linux) PLAT=linux ;;
  *) fail "This installer is for macOS and Linux. On Windows use install.ps1 (see the README)." ;;
esac
case "$(uname -m)" in
  x86_64|amd64) ARCH=x64 ;;
  arm64|aarch64) ARCH=arm64 ;;
  *) fail "Unsupported processor: $(uname -m)" ;;
esac
command -v curl >/dev/null || fail "curl is missing (e.g. sudo apt install curl)."
command -v tar >/dev/null || fail "tar is missing."

mkdir -p "$DIR"
TMP="$(mktemp -d)"; trap 'rm -rf "$TMP"' EXIT

# 1. Nova itself (source files only, a few hundred KB)
say "Downloading Nova"
fetch "https://codeload.github.com/$OWNER_REPO/tar.gz/refs/heads/$BRANCH" "$TMP/nova.tar.gz"
mkdir "$TMP/src" && tar -xzf "$TMP/nova.tar.gz" -C "$TMP/src" --strip-components=1
[ -f "$TMP/src/src/main.js" ] || fail "The download looks incomplete. Try again."
rm -rf "$DIR/app.old"; [ -d "$DIR/app" ] && mv "$DIR/app" "$DIR/app.old"
mkdir "$DIR/app"
cp -R "$TMP/src/src" "$TMP/src/package.json" "$TMP/src/install.sh" "$DIR/app/"
mkdir -p "$DIR/app/build" && cp "$TMP/src/build/icon.png" "$DIR/app/build/" 2>/dev/null || true
rm -rf "$DIR/app.old"

# 2. The browser engine (Electron), the exact version Nova is built and tested with
VER="$(grep -A3 '"node_modules/electron":' "$TMP/src/package-lock.json" | sed -n 's/.*"version": *"\([0-9.]*\)".*/\1/p' | head -1)"
[ -n "$VER" ] || fail "Could not work out the engine version."
if [ "$(cat "$DIR/engine/VERSION" 2>/dev/null)" != "$VER-$PLAT-$ARCH" ]; then
  say "Downloading the browser engine (about 100 MB, one time only)"
  fetch "https://github.com/electron/electron/releases/download/v$VER/electron-v$VER-$PLAT-$ARCH.zip" "$TMP/engine.zip"
  rm -rf "$DIR/engine" && mkdir "$DIR/engine"
  if [ "$PLAT" = darwin ]; then
    ditto -x -k "$TMP/engine.zip" "$DIR/engine"        # keeps the app bundle's symlinks intact
  elif command -v unzip >/dev/null; then
    unzip -q "$TMP/engine.zip" -d "$DIR/engine"
  elif command -v python3 >/dev/null; then
    python3 -m zipfile -e "$TMP/engine.zip" "$DIR/engine"
    chmod +x "$DIR/engine/electron" "$DIR/engine/chrome_crashpad_handler" "$DIR/engine/chrome-sandbox" 2>/dev/null || true
  else
    fail "Need 'unzip' to unpack the engine (e.g. sudo apt install unzip)."
  fi
  echo "$VER-$PLAT-$ARCH" > "$DIR/engine/VERSION"
else
  say "Browser engine is up to date"
fi
if [ "$PLAT" = darwin ]; then ENGINE="$DIR/engine/Electron.app/Contents/MacOS/Electron"; else ENGINE="$DIR/engine/electron"; fi
[ -x "$ENGINE" ] || fail "The engine did not unpack correctly. Run the installer again."

# Some Linux systems (e.g. Ubuntu 24.04+) block the sandbox Chromium uses unless it's set up as root.
EXTRA=""
if [ "$PLAT" = linux ] && [ "$(cat /proc/sys/kernel/apparmor_restrict_unprivileged_userns 2>/dev/null)" = 1 ]; then
  if [ "$(stat -c %u%a "$DIR/engine/chrome-sandbox" 2>/dev/null)" != 04755 ]; then
    say "Your system needs the browser sandbox set up as admin (asks for your password once)."
    if sudo chown root:root "$DIR/engine/chrome-sandbox" && sudo chmod 4755 "$DIR/engine/chrome-sandbox"; then :; else
      say "Skipped; Nova will run without the extra sandbox."; EXTRA="--no-sandbox"
    fi
  fi
fi

# 3. The `nova` command
say "Adding the 'nova' command"
mkdir -p "$BIN"
cat > "$BIN/nova" <<EOF
#!/usr/bin/env bash
# Start Nova Browser. Any URLs given open in tabs. 'nova update' gets the latest version.
if [ "\${1:-}" = "update" ]; then curl -fsSL https://raw.githubusercontent.com/$OWNER_REPO/$BRANCH/install.sh | bash; exit; fi
NOVA_NO_UPDATE=1 nohup "$ENGINE" $EXTRA "$DIR/app" "\$@" >/dev/null 2>&1 &
EOF
chmod +x "$BIN/nova"

case ":$PATH:" in
  *":$BIN:"*) ;;
  *)
    for rc in "$HOME/.zshrc" "$HOME/.bashrc"; do
      if [ -f "$rc" ] || { [ "$rc" = "$HOME/.zshrc" ] && [ "$PLAT" = darwin ]; }; then
        grep -q 'nova-browser PATH' "$rc" 2>/dev/null || printf '\nexport PATH="$HOME/.local/bin:$PATH"  # nova-browser PATH\n' >> "$rc"
      fi
    done
    ;;
esac

if [ "$PLAT" = linux ]; then
  apps="$HOME/.local/share/applications"; mkdir -p "$apps"
  cat > "$apps/nova-browser.desktop" <<EOF
[Desktop Entry]
Name=Nova Browser
Exec=$BIN/nova %U
Icon=$DIR/app/build/icon.png
Type=Application
Categories=Network;WebBrowser;
MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;
EOF
fi

say "Done! Starting Nova..."
"$BIN/nova"
case ":$PATH:" in
  *":$BIN:"*) say "Next time, just type:  nova" ;;
  *) say "Next time, open a new terminal and type:  nova" ;;
esac
say "To update later, type:  nova update"
