#!/usr/bin/env bash
# Sets up mira-serve on a Linux server, sent and started by Mira (Add a server) over SSH, or by hand :
#   bash install.sh [archive.tgz]
# Installs Node.js if it is missing, unpacks mira-serve in ~/mira-serve, keeps it running as a user service, and says
# which agents are installed. Safe to run again : it updates in place and keeps the pairing code.
set -euo pipefail
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ARCHIVE="${1:-/tmp/mira-serve.tgz}"
DIR="$HOME/mira-serve"
SUDO=""; [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null && SUDO="sudo"

say "1/5  Node.js"
if command -v node >/dev/null && [ "$(node -p 'process.versions.node.split(".")[0]')" -ge 20 ]; then
  echo "Node.js $(node -v) is here."
else
  if command -v apt-get >/dev/null; then
    $SUDO apt-get update -y && $SUDO apt-get install -y ca-certificates curl gnupg build-essential python3 git
    curl -fsSL https://deb.nodesource.com/setup_22.x | $SUDO -E bash -
    $SUDO apt-get install -y nodejs
  elif command -v dnf >/dev/null; then
    $SUDO dnf install -y gcc-c++ make python3 git curl
    curl -fsSL https://rpm.nodesource.com/setup_22.x | $SUDO bash -
    $SUDO dnf install -y nodejs
  else
    echo "Install Node.js 20 or later, then run this again."; exit 1
  fi
  echo "Node.js $(node -v) installed."
fi
command -v make >/dev/null || { command -v apt-get >/dev/null && $SUDO apt-get install -y build-essential python3; } || true

say "2/5  mira-serve"
mkdir -p "$DIR"
tar xzf "$ARCHIVE" -C "$DIR"
cd "$DIR" && npm install --omit=dev --no-audit --no-fund --loglevel=error
echo "Installed in $DIR."

say "3/5  Keep it running"
NODE="$(command -v node)"
if command -v systemctl >/dev/null && systemctl --user show-environment >/dev/null 2>&1; then
  mkdir -p "$HOME/.config/systemd/user"
  cat > "$HOME/.config/systemd/user/mira-serve.service" <<EOF
[Unit]
Description=Mira Terminal server
After=network-online.target

[Service]
WorkingDirectory=$DIR
ExecStart=$NODE serve.mjs
Restart=on-failure
Environment=PATH=$HOME/.local/bin:$HOME/.npm-global/bin:/usr/local/bin:/usr/bin:/bin

[Install]
WantedBy=default.target
EOF
  systemctl --user daemon-reload
  systemctl --user enable --now mira-serve >/dev/null
  systemctl --user restart mira-serve
  loginctl enable-linger "$USER" 2>/dev/null || $SUDO loginctl enable-linger "$USER" 2>/dev/null || true
  echo "Running as a service: it starts again after a reboot."
else
  pkill -f "$DIR/serve.mjs" 2>/dev/null || true
  # its log holds the pairing link : readable by this user only
  rm -f "$DIR/serve.log"
  ( umask 077; nohup "$NODE" "$DIR/serve.mjs" > "$DIR/serve.log" 2>&1 & )
  echo "Running in the background (no systemd here: start it again after a reboot with: cd $DIR && node serve.mjs)."
fi
sleep 2

say "4/5  Agents"
for a in claude codex gemini cursor-agent copilot grok agy; do
  if bash -lc "command -v $a" >/dev/null 2>&1; then echo "  ✓ $a"; else echo "  · $a (not installed)"; fi
done
command -v tailscale >/dev/null && echo "  ✓ Tailscale" || echo "  · Tailscale (not installed: your phone reaches this server only through Tailscale, which encrypts; install it here and on your phone)"

say "5/5  Pair your phone"
cd "$DIR" && "$NODE" serve.mjs pair || true
echo "MIRA-SERVER-READY"
