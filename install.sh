#!/usr/bin/env bash
# Nova Browser installer for macOS and Linux.
#
#   curl -fsSL https://raw.githubusercontent.com/Themoat-AI/Web-browser/claude/quirky-wozniak-89e3qq/install.sh | bash
#
# Downloads Nova into ~/nova-browser (or $NOVA_DIR), installs what it needs,
# and adds a `nova` command. Run it again any time to update.
set -euo pipefail

REPO="https://github.com/Themoat-AI/Web-browser.git"
BRANCH="claude/quirky-wozniak-89e3qq"
DIR="${NOVA_DIR:-$HOME/nova-browser}"
BIN="$HOME/.local/bin"

say() { printf '\033[1;35m==>\033[0m %s\n' "$*"; }
fail() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

command -v git >/dev/null 2>&1 || {
  if [ "$(uname)" = "Darwin" ]; then fail "Git is missing. Run:  xcode-select --install   then run this installer again."
  else fail "Git is missing. Install it (e.g. sudo apt install git) and run this installer again."; fi
}
command -v node >/dev/null 2>&1 || fail "Node.js is missing. Install the LTS version from https://nodejs.org, then open a new terminal and run this installer again."
command -v npm >/dev/null 2>&1 || fail "npm is missing. It comes with Node.js: https://nodejs.org"
major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$major" -ge 20 ] || fail "Node.js $major is too old. Install version 20 or newer from https://nodejs.org"

if [ -d "$DIR/.git" ]; then
  say "Updating Nova in $DIR"
  git -C "$DIR" pull --ff-only --quiet
else
  [ -e "$DIR" ] && fail "$DIR already exists and is not a Nova install. Set NOVA_DIR to another folder."
  say "Downloading Nova into $DIR"
  git clone --quiet --depth 1 --branch "$BRANCH" "$REPO" "$DIR"
fi

say "Installing (this downloads the browser engine, about 100 MB)"
(cd "$DIR" && npm install --no-audit --no-fund --no-update-notifier --loglevel=error)

say "Adding the 'nova' command"
mkdir -p "$BIN"
cat > "$BIN/nova" <<EOF
#!/usr/bin/env bash
# Start Nova Browser. Any URLs given are opened in tabs.
cd "$DIR" || exit 1
if [ "\${1:-}" = "update" ]; then exec bash "$DIR/install.sh"; fi
nohup "$DIR/node_modules/.bin/electron" . "\$@" >/dev/null 2>&1 &
EOF
chmod +x "$BIN/nova"

# Make sure ~/.local/bin is on PATH for future terminals
case ":$PATH:" in
  *":$BIN:"*) ;;
  *)
    for rc in "$HOME/.zshrc" "$HOME/.bashrc"; do
      if [ -f "$rc" ] || [ "$rc" = "$HOME/.zshrc" -a "$(uname)" = "Darwin" ]; then
        grep -q 'nova-browser PATH' "$rc" 2>/dev/null || printf '\nexport PATH="$HOME/.local/bin:$PATH"  # nova-browser PATH\n' >> "$rc"
      fi
    done
    ;;
esac

# Linux: app-menu entry
if [ "$(uname)" = "Linux" ]; then
  apps="$HOME/.local/share/applications"; mkdir -p "$apps"
  cat > "$apps/nova-browser.desktop" <<EOF
[Desktop Entry]
Name=Nova Browser
Exec=$BIN/nova %U
Icon=$DIR/build/icon.png
Type=Application
Categories=Network;WebBrowser;
MimeType=text/html;x-scheme-handler/http;x-scheme-handler/https;
EOF
fi

say "Done! Start Nova with:  nova"
case ":$PATH:" in *":$BIN:"*) ;; *) say "(Open a new terminal first, or run:  $BIN/nova)";; esac
say "Update later with:  nova update"
