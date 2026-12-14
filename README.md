<h1 align="center">
  <img src="docs/assets/mira-icon.png" alt="Mira" width="64" valign="middle" /> Mira Terminal
</h1>

<p align="center">
  <img src="https://img.shields.io/badge/license-MIT-ededed?style=flat&labelColor=000000" alt="License: MIT" />
  <a href="https://github.com/mira-foundry/mira-terminal/releases"><img src="https://img.shields.io/github/v/release/mira-foundry/mira-terminal?include_prereleases&style=flat&labelColor=000000&color=ededed&label=release" alt="Latest release" /></a>
  <img src="https://img.shields.io/badge/macOS%20%7C%20Windows%20%7C%20Linux-ededed?style=flat&labelColor=000000" alt="Platforms: macOS, Windows and Linux" />
  <img src="https://img.shields.io/badge/status-early%20preview-f5a524?style=flat&labelColor=000000" alt="Status: early preview" />
  <a href="https://github.com/mira-foundry/mira-terminal/actions/workflows/ci.yml"><img src="https://github.com/mira-foundry/mira-terminal/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
  <a href="https://x.com/mira_terminal"><img src="https://img.shields.io/badge/%40mira__terminal-ededed?style=flat&logo=x&logoColor=white&labelColor=000000" alt="Mira Terminal on X" /></a>
</p>

<h2 align="center">All in view. Your projects, agents and tasks.</h2>

<p align="center">
  A terminal made for coding agents. Run them side by side, see a live diagram of every project, and keep every task on one board, on your machine.
</p>

<h3 align="center"><a href="https://www.mira-terminal.com"><ins>mira-terminal.com</ins></a> &nbsp;&nbsp; <a href="https://github.com/mira-foundry/mira-terminal/releases/latest"><ins>Download Mira</ins></a> &nbsp;&nbsp; <a href="https://www.mira-terminal.com/docs"><ins>Docs</ins></a> &nbsp;&nbsp; <a href="https://x.com/mira_terminal"><ins>X</ins></a> &nbsp;&nbsp; <a href="#features"><ins>See the features →</ins></a></h3>

<p align="center">
  <img src="docs/assets/readme-hero.jpg" alt="Mira Terminal with Claude Code, Codex and Gemini CLI in one window and the live diagram of the project on the right" width="960" />
</p>

## Why Mira

You run Claude Code in one terminal, Codex in another, and lose track of both. Mira puts every agent of every project in one window, draws the diagram of your code, and keeps the work on one board.

- **No server, no account, no key stored.** Mira is a window on the tools you already have. Your code goes to your agent, as in any terminal, and nowhere else.
- **A diagram you can trust.** Every link on the diagram points to a line of code.
- **One agent per branch.** Start from a block of the diagram, and that part of the project gets its own branch, terminal and agent.

## Features

<table>
<tr>
<td width="50%" valign="middle">

### The project diagram

Open a project and your own agent draws its architecture, whichever one you use: the apps, the services, the data and what moves between them. Each link is proven by a line of code, and the diagram stays up to date as the project moves. Click a block to start an agent on it.

</td>
<td width="50%">
  <picture><source srcset="docs/assets/readme-features/map.webp" type="image/webp"><img src="docs/assets/readme-features/map.poster.jpg" alt="The diagram of a project, with services and the links between them" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Every agent, side by side

Claude Code on top, Codex under it, Gemini in the next tab. Tabs, split panes and several windows. Each agent keeps its own message box and tells you when it needs you. Reopen Mira and every agent tab is back, with your last three exchanges on top.

</td>
<td width="50%">
  <picture><source srcset="docs/assets/readme-features/agents.webp" type="image/webp"><img src="docs/assets/readme-features/agents.poster.jpg" alt="Several coding agents running in split panes" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### All your projects in one place

Every project in the sidebar with its agents under it. Sort them into folders, and see your servers there too, each with its projects and the tabs open on it. A turning ring while an agent works, a green mark when it is done, a yellow one when it needs you. Hover a tab to read its last message.

</td>
<td width="50%">
  <picture><source srcset="docs/assets/readme-features/projects.webp" type="image/webp"><img src="docs/assets/readme-features/projects.poster.jpg" alt="The sidebar with projects and the agents running in each one" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Tasks that get done

A board for all your projects, as a board, a list or a table. Hand a task to an agent and start it from its card. Your agents share the board: they move the task they work on to review for you to test, add the ones worth keeping, and see what you or another agent changed, several at once. Each task keeps its history, from the idea to done. Tasks are saved in your repository, not on a server.

</td>
<td width="50%">
  <picture><source srcset="docs/assets/readme-features/tasks.webp" type="image/webp"><img src="docs/assets/readme-features/tasks.poster.jpg" alt="The task board with tasks given to agents" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### A message box that talks your way

Type, paste a screenshot, drop a file or just speak. Dictation runs on your machine. The mode and the model sit inside the box: pick what the agent may do without asking, and change the model for that conversation. The agent's own input stays in the terminal, so every command, shortcut and menu still works.

</td>
<td width="50%">
  <picture><source srcset="docs/assets/readme-features/box.webp" type="image/webp"><img src="docs/assets/readme-features/box.poster.jpg" alt="The message box above an agent's terminal" width="100%" /></picture>
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Your limits in view

Several accounts for each agent, each with its usage. Click a meter for the detail of every limit and to change account. When one account is full, Mira moves on to the next one that still has room, and the Claude Code tabs already open continue their conversation there, so a long task never stops halfway.

</td>
<td width="50%">
  <img src="docs/assets/readme-features/usage.jpg" alt="Usage meters for each agent account" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Your agents on your phone

Pair your phone once with a QR code, and follow and answer every agent from it. The phone reaches Mira over Tailscale only, so everything between the two is encrypted, from any network. Add it to the Home Screen and it opens like an app. **Switch to your phone**: one button moves every Claude Code agent to a server, with its work and its conversation. The phone follows them there, and they come back when you open your computer.

</td>
<td width="50%">
  <img src="docs/assets/readme-features/phone.jpg" alt="An agent's conversation in the phone app" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Agents that keep working on a server

Add a virtual machine you rent, a VPS or a GPU machine, by the SSH command your provider gives you. Agents run there in tmux and keep going while your computer is closed, and you follow and answer them from your phone like the ones on your computer. A RunPod pod is added by its relay command, stopped from Mira so it is no longer billed, and started again. Chat with the local models Ollama runs there, images included.

</td>
<td width="50%">
  <img src="docs/assets/readme-features/servers.jpg" alt="Two servers in the sidebar with their projects, and an agent running on one of them" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Your files next to your agents

The Files panel shows the project's tree, and a file opens in a tab with the VS Code editor. Markdown notes too.

</td>
<td width="50%">
  <img src="docs/assets/readme-features/files.jpg" alt="The files of a project and a file open in the editor" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Pull requests to review

The Reviews page lists the pull requests open on GitHub, project by project, read with your own `gh`. One click opens an agent in the project to read and test one with you.

</td>
<td width="50%">
  <img src="docs/assets/readme-features/reviews.jpg" alt="The Reviews page with the pull requests open in each project" width="100%" />
</td>
</tr>
<tr>
<td width="50%" valign="middle">

### Everything your agents can use

The Customize page shows the plugins, MCP servers, skills, subagents, rules, commands and hooks of Claude Code and Codex, read from their own settings, and which servers still wait for a sign-in.

</td>
<td width="50%">
  <img src="docs/assets/readme-features/customize.jpg" alt="The Customize page with plugins, MCP servers and skills" width="100%" />
</td>
</tr>
</table>

### And also

- **Several agents in one project.** When an agent already works in a project, the next one gets its own copy of it, and its work comes back to the main branch when it is done.
- **Tabs that come back.** Reopen Mira and every agent tab is back, each Claude Code tab in its own conversation, with your last exchanges on top.
- **One search for everything.** ⌘K finds actions, open tabs, projects, blocks of the diagram and agents.
- **The ports open on your computer.** The status bar lists the programs that listen on a port, to open, copy or stop each one.
- **Your colours.** Light, dark and high contrast themes, a tint of your choice, and the terminal palettes you know.

## Supported agents

Mira finds these on your computer and gives each one its logo, its message box and its permission modes. Any other agent that runs in a terminal runs in Mira too.

<p>
  <a href="https://docs.anthropic.com/en/docs/claude-code"><kbd><img src="https://www.google.com/s2/favicons?domain=claude.ai&sz=64" alt="" width="16" valign="middle" /> Claude Code</kbd></a> &nbsp;
  <a href="https://github.com/openai/codex"><kbd><img src="https://www.google.com/s2/favicons?domain=openai.com&sz=64" alt="" width="16" valign="middle" /> Codex</kbd></a> &nbsp;
  <a href="https://github.com/google-gemini/gemini-cli"><kbd><img src="docs/assets/agents/gemini.png" alt="" width="16" valign="middle" /> Gemini CLI</kbd></a> &nbsp;
  <a href="https://cursor.com/cli"><kbd><img src="docs/assets/agents/cursor.png" alt="" width="16" valign="middle" /> Cursor CLI</kbd></a> &nbsp;
  <a href="https://docs.github.com/en/copilot/how-tos/set-up/install-copilot-cli"><kbd><img src="https://www.google.com/s2/favicons?domain=github.com&sz=64" alt="" width="16" valign="middle" /> GitHub Copilot CLI</kbd></a> &nbsp;
  <a href="https://antigravity.google"><kbd><img src="https://www.google.com/s2/favicons?domain=antigravity.google&sz=64" alt="" width="16" valign="middle" /> Antigravity CLI</kbd></a> &nbsp;
  <a href="https://x.ai/cli"><kbd><img src="https://www.google.com/s2/favicons?domain=x.ai&sz=64" alt="" width="16" valign="middle" /> Grok CLI</kbd></a> &nbsp;
  <kbd>+ any CLI agent</kbd>
</p>

## Getting started

### Download

| System | File |
|---|---|
| macOS, Apple silicon | [`Mira-Terminal-macos-arm64.dmg`](https://github.com/mira-foundry/mira-terminal/releases/latest/download/Mira-Terminal-macos-arm64.dmg) |
| macOS, Intel | [`Mira-Terminal-macos-x64.dmg`](https://github.com/mira-foundry/mira-terminal/releases/latest/download/Mira-Terminal-macos-x64.dmg) |
| Windows 10/11, x64 | [`Mira-Terminal-windows-x64.exe`](https://github.com/mira-foundry/mira-terminal/releases/latest/download/Mira-Terminal-windows-x64.exe) |
| Linux, x64 | [`Mira-Terminal-linux-x64.AppImage`](https://github.com/mira-foundry/mira-terminal/releases/latest/download/Mira-Terminal-linux-x64.AppImage) |

On a Mac you can also use Homebrew. Mira is not in Homebrew's main catalogue yet, so you add its tap and trust it once; after that, `brew upgrade` keeps Mira up to date:

```bash
brew tap mira-foundry/tap
brew trust --tap mira-foundry/tap
brew install --cask mira-terminal
```

Every release and its notes are on [GitHub Releases](https://github.com/mira-foundry/mira-terminal/releases).

**First launch.** Early builds are not signed yet, so your system warns you once:

- **macOS:** right-click Mira Terminal in Applications and choose **Open**, or run `xattr -dr com.apple.quarantine "/Applications/Mira Terminal.app"`.
- **Windows:** when SmartScreen appears, choose **More info**, then **Run anyway**. Agents run in Git Bash, so install [Git for Windows](https://git-scm.com/download/win) first.
- **Linux:** make the AppImage executable with `chmod +x Mira-Terminal-linux-x64.AppImage`, then run it.

You also need at least one coding agent CLI installed and signed in, and Python 3 for the project diagram (on a Mac, macOS offers to install it with the Command Line Tools).

### Build from source

**Requirements:** Node.js 24 or newer, pnpm 12, Python 3, and a C++ toolchain to compile the native terminal module: the Xcode Command Line Tools on macOS (`xcode-select --install`), Visual Studio Build Tools on Windows, `build-essential` on Linux.

```bash
git clone https://github.com/mira-foundry/mira-terminal.git mira-terminal
cd mira-terminal
pnpm install   # also rebuilds node-pty for Electron
pnpm dev
```

An older pnpm (10 or 11) fails with `Failed to switch pnpm to v12…`: upgrade it first (`brew upgrade pnpm` or `npm install -g pnpm@12`).

| Command | What it does |
|---|---|
| `pnpm dev` | Runs the app with hot reload |
| `pnpm build` | Builds the app into `out/` |
| `pnpm start` | Runs the built app |
| `pnpm typecheck` | Type-checks the whole project |
| `pnpm check` | Everything CI runs: typecheck, build, Python and viewer syntax checks |
| `pnpm dist:mac -- --arm64` | Packages the macOS app into `dist/` (`--x64` for Intel) |
| `pnpm dist:win` | Packages the Windows installer into `dist/` |
| `pnpm dist:linux` | Packages the Linux AppImage into `dist/` |

macOS is where Mira is used every day. Windows and Linux builds are new: reports and fixes from people on those systems are very welcome.

The full documentation is at [mira-terminal.com/docs](https://www.mira-terminal.com/docs), and guides for working with coding agents at [mira-terminal.com/runbook](https://www.mira-terminal.com/runbook).

## Trusted projects

A repository can ship its own diagram, and a diagram can hold checks: shell commands and network calls. Mira never runs them, and never starts an agent on a project by itself, until you choose **Trust project**. Without trust you still get the diagram, the terminals and your agents. A git repository you started on your computer, or a project created in Mira, starts trusted. A cloned repository, a folder with no repository and a downloaded folder do not.

Trust belongs to a folder and stays after a `git pull`. Turn it off in **Settings › Privacy and security** before pulling code you have not read. The skill follows the same rule: the diagram server runs checks only when started with `--trust`.

## The diagram without the app

In the app, the diagram is drawn by your own agent: Claude Code, Codex, Gemini CLI, Cursor CLI, Copilot CLI or Grok CLI, the one you choose in Settings, or the first one installed. The same tools also work on their own, from this repository, with any of these agents and Python 3:

```bash
python3 skill/miraterminal/orchestrate.py --root /path/to/your/project --agent codex   # draw the diagram: claude, codex, gemini, cursor, copilot or grok
python3 skill/miraterminal/server.py --root /path/to/your/project                     # open it in your browser
```

Add `--trust` to the server only for a project you trust: it lets the diagram's checks run (shell commands, network calls).

With Claude Code, the diagram is also a skill:

```bash
sh install.sh /path/to/your/project          # copy the skill into the project
sh install.sh /path/to/your/project --link   # or link it, to follow this repository
sh install.sh --global                       # or install it for every project
```

Then run `/miraterminal` in Claude Code: it draws the diagram and opens it in your browser.

## How it is built

| Folder | What lives there |
|---|---|
| `src/main` | Electron main process: windows, terminals (node-pty), projects, agents, diagram server, dictation |
| `src/preload` | The bridge between the UI and the main process: only these functions are exposed |
| `src/renderer` | The interface: React 19, Tailwind CSS 4, xterm.js, Monaco |
| `skill/miraterminal` | The project diagram: indexer and server (Python), viewer (plain JavaScript, Three.js) |
| `board` | The task tools agents use for a project's board: a small local MCP server, no network |

The look follows one small design system, described in [`DESIGN.md`](DESIGN.md): pure black, hairline borders, colour only for state.

## Contributing

Contributions are welcome. Read [`CONTRIBUTING.md`](.github/CONTRIBUTING.md) before opening a pull request, and open an [issue](https://github.com/mira-foundry/mira-terminal/issues/new/choose) for bugs and ideas.

Found a security issue? Please report it privately, as described in [`SECURITY.md`](.github/SECURITY.md).

## License

[MIT](LICENSE). Third-party code and assets are listed in [`THIRD_PARTY_NOTICES`](THIRD_PARTY_NOTICES). Agent names and logos belong to their owners and are only used to identify the tools Mira launches.
