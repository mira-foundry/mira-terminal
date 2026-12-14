# mira-serve

Mira Terminal on a server you rent: your coding agents keep working while your computer is closed, and you drive them from your phone.

`mira-serve` runs the agents installed on the server (Claude Code, Codex, Gemini CLI…) in terminals, and serves the same phone app as the Mira desktop app (Settings › Phone & servers). Your phone talks to the server directly, over your own private network: nothing goes through a Mira server.

## What you need

- A Linux server (any small VPS is enough) with **Node.js 20 or later**, `git` and the build tools (`build-essential` on Debian and Ubuntu) to compile the terminal library.
- **Tailscale** on the server and on your phone, so the phone reaches the server privately from anywhere. Do not open the port to the internet.
- The agents you want, installed and signed in on the server.

## The easy way: from Mira

In Mira, click the status bar item that says where your agents run (bottom right), then **Add a server**. Give the server's SSH address: Mira sends mira-serve, installs Node.js if needed, keeps it running after a reboot, lists the agents it finds, and shows the QR code for your phone. Everything below is what it does, if you prefer to do it by hand.

## Install by hand

```sh
git clone https://github.com/mira-foundry/mira-terminal.git
cd mira-terminal/remote
npm install
```

Sign in to your agents once, on the server (for example `claude`, then `/login`; `codex login`).

Add your project folders:

```sh
node serve.mjs add ~/projects/my-app
```

Without any, `mira-serve` lists the folders in `~/projects`, else your home folder.

## Start

```sh
node serve.mjs
```

It prints one QR code per address. On your phone, scan the **Tailscale** one, then choose **Add to Home Screen**: Mira opens like an app, already paired. If it asks to pair, tap **Paste the link** after copying the code's link (on an iPhone, press and hold the link the Camera app shows, then **Copy Link**). From there you see the sessions running on the server, open one, write to the agent, and start a new agent in a project.

`node serve.mjs pair` prints the codes again. `node serve.mjs reset` makes a new pairing code: phones paired before must scan again.

Options: `--port 3788` and `--host 0.0.0.0`, or the `MIRA_PORT` and `MIRA_HOST` variables. To listen on Tailscale only: `--host "$(tailscale ip -4)"`.

## Keep it running

As a user service with systemd, so it starts again after a reboot and keeps running when you log out:

```sh
mkdir -p ~/.config/systemd/user
cat > ~/.config/systemd/user/mira-serve.service <<EOF
[Unit]
Description=Mira Terminal server
After=network-online.target

[Service]
WorkingDirectory=%h/mira-terminal/remote
ExecStart=$(command -v node) serve.mjs
Restart=on-failure

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable --now mira-serve
loginctl enable-linger "$USER"
journalctl --user -u mira-serve -n 40   # the QR codes are in the log
```

## Security

Anyone with the pairing code can type into the terminals of this server, with the rights of the user that runs it. Keep the code to yourself, run `mira-serve` as a normal user (not root), keep on the server only what you accept the agents to touch, and reach it through Tailscale rather than an open port.

## Agents' terms

Check the terms of each agent you run on a server. Using your own subscription on a server only you use is common; sharing one account between several people is usually not allowed.
