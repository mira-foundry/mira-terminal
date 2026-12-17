#!/usr/bin/env bash
# Sets up mira-serve on a Linux server, sent and started by Mira (Add a server) over SSH, or by hand :
#   bash install.sh [archive.tgz] [phone]
# With "phone" (Mira's Switch to your phone setup), it also installs what the agents moved here need : git, tmux,
# Claude Code and Tailscale, and asks to sign in to the last two.
# Installs Node.js if it is missing, unpacks mira-serve in ~/mira-serve, keeps it running as a user service, says
# which agents are installed, and installs Tailscale (signed in from the link it prints), which the phone goes through. Safe to run again : it updates in place and keeps the pairing code.
set -euo pipefail
say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
ARCHIVE="${1:-/tmp/mira-serve.tgz}"
PHONE="${2:-}"
DIR="$HOME/mira-serve"
SUDO=""; [ "$(id -u)" -ne 0 ] && command -v sudo >/dev/null && SUDO="sudo"

say "1/6  Node.js"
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

say "2/6  mira-serve"
mkdir -p "$DIR"
tar xzf "$ARCHIVE" -C "$DIR"
cd "$DIR" && npm install --omit=dev --no-audit --no-fund --loglevel=error
echo "Installed in $DIR."

say "3/6  Keep it running"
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

if [ "$PHONE" = phone ]; then
  say "For your phone: git and tmux"
  if ! command -v git >/dev/null || ! command -v tmux >/dev/null; then
    if command -v apt-get >/dev/null; then $SUDO apt-get update -qq && $SUDO apt-get install -y git tmux
    elif command -v dnf >/dev/null; then $SUDO dnf install -y git tmux; fi
  fi
  echo "git and tmux are here."

  say "For your phone: Claude Code"
  # its installer puts it in ~/.local/bin, which a login shell does not always look in : added for every shell to come
  # (the agents moved here run in tmux, in such a shell)
  export PATH="$HOME/.local/bin:$PATH"
  for f in "$HOME/.profile" "$HOME/.bashrc"; do
    grep -qs 'mira: claude code' "$f" || printf '\nexport PATH="$HOME/.local/bin:$PATH"  # mira: claude code\n' >> "$f"
  done
  if command -v claude >/dev/null 2>&1; then echo "Claude Code is here."
  else curl -fsSL https://claude.ai/install.sh | bash; fi

  say "For your phone: Tailscale"
  command -v tailscale >/dev/null || curl -fsSL https://tailscale.com/install.sh | sh
  if ! tailscale status >/dev/null 2>&1; then
    echo "Sign in with the same Tailscale account as your phone: open the link below."
    $SUDO tailscale up
  fi
  # the phone reaches mira-serve by this server's Tailscale name over HTTPS when the tailnet allows it (tailnet.mjs)
  command -v systemctl >/dev/null && systemctl --user restart mira-serve 2>/dev/null || true
  echo "Tailscale is on: $(tailscale status --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{console.log(JSON.parse(s).Self.DNSName.replace(/\.$/,""))}catch{console.log("signed in")}})')"
fi

say "4/6  Agents"
for a in claude codex gemini cursor-agent copilot grok agy; do
  if bash -lc "command -v $a" >/dev/null 2>&1; then echo "  ✓ $a"; else echo "  · $a (not installed)"; fi
done

say "5/6  Tailscale"
# the phone reaches this server through Tailscale only : encrypted from the phone to here, never on the open internet
if ! command -v tailscale >/dev/null; then
  curl -fsSL https://tailscale.com/install.sh | $SUDO sh || echo "Tailscale could not be installed. See https://tailscale.com/download/linux, then run this again."
fi
if command -v tailscale >/dev/null && ! tailscale status >/dev/null 2>&1; then
  echo "Sign this server in to your Tailscale account, the same as on your phone: open the link below in your browser."
  $SUDO tailscale up || echo "Not signed in. Run: sudo tailscale up"
fi
# mira-serve asks Tailscale for this server's name and HTTPS address as this user, not as root
if command -v tailscale >/dev/null && [ -n "$SUDO" ]; then $SUDO tailscale set --operator="$USER" 2>/dev/null || true; fi
if tailscale status >/dev/null 2>&1; then echo "Tailscale is on."; else echo "Tailscale is not on yet: your phone cannot reach this server until it is."; fi

say "6/6  Pair your phone"
if [ "$PHONE" = phone ]; then
  echo "Nothing to scan here: pair your phone with your computer's Mira. When you switch to your phone, it follows your agents to this server by itself."
else
  cd "$DIR" && "$NODE" serve.mjs pair || true
fi
echo "MIRA-SERVER-READY"
# set up : said now, so Mira's checklist moves on while Claude Code is signed in to
[ "$PHONE" = phone ] && touch "$DIR/.ready"
if [ "$PHONE" = phone ] && ! [ -f "$HOME/.claude/.credentials.json" ]; then
  say "Last step: sign in to Claude Code"
  echo "Claude Code opens now: choose a look, then sign in with your Claude account (open the link it shows). Type /exit when it is done."
  claude || true
fi
