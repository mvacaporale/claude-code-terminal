---
type: note
tags: [obsidian-plugin, claude-code, terminal, ai-tools]
context:
last_edited: 2026-07-09
summary: Documentation for the Claude Obsidian Plugin (formerly Claude Code Terminal), detailing installation, features, usage, and configuration for AI coding assistance.
---

# Claude Obsidian Plugin

_Shown in Obsidian as "Claude Obsidian Plugin"; the plugin id, folder and repo are still `claude-code-terminal`._

An embedded terminal plugin for Obsidian that integrates with [Claude Code](https://docs.anthropic.com/en/docs/claude-code), Anthropic's AI coding assistant.
<img width="470" height="332" alt="Screenshot 2026-02-02 at 12 12 32 AM" src="https://github.com/user-attachments/assets/af19d945-8028-476d-bba8-9ace8b482ab9" />



![Obsidian](https://img.shields.io/badge/Obsidian-1.5.0+-purple)
![Platform](https://img.shields.io/badge/Platform-Desktop%20Only-blue)
![License](https://img.shields.io/badge/License-MIT-green)

## Features

- **Floating Terminal**: Quick-access popup window
- **Sidebar Integration**: Dock to Obsidian's native right sidebar
- **Auto-launch Claude**: Optionally start Claude Code automatically when terminal opens
- **Theme Matching**: Terminal colors adapt to your Obsidian theme
- **Resizable & Draggable**: Floating window can be positioned and resized
- **Full PTY Support**: Real terminal emulation via node-pty
- **Paste screenshots**: <kbd>Cmd+V</kbd> with an image on the clipboard saves it to a temp file and pastes its path, which Claude Code attaches as an image (local tabs only)
- **Reopen closed tabs**: the clock button lists your last 10 closed tabs (named or not) under *Recently closed*; click one to resume that Claude session

## Requirements

- **Obsidian** 1.5.0 or later (desktop only)
- **Claude Code CLI** installed and configured ([installation guide](https://docs.anthropic.com/en/docs/claude-code))
- **Node.js** 18+ (for building from source)
- **Build tools** for compiling native modules (Xcode Command Line Tools on macOS, build-essential on Linux, Visual Studio Build Tools on Windows)

## Installation

This fork isn't in Obsidian's Community plugins list (searching there finds the original upstream plugin, without the features below).

### From a release (macOS and Windows, no build tools needed)

1. Install [Claude Code](https://docs.anthropic.com/en/docs/claude-code) and run `claude` once in a normal terminal to sign in.
2. Download `claude-code-terminal.zip` from the [latest release](https://github.com/mvacaporale/claude-code-terminal/releases/latest).
3. Unzip it into your vault's plugin folder, so you end up with `<vault>/.obsidian/plugins/claude-code-terminal/main.js`:
   ```bash
   cd /path/to/your/vault/.obsidian/plugins
   unzip ~/Downloads/claude-code-terminal.zip
   xattr -dr com.apple.quarantine claude-code-terminal   # macOS only: lets the downloaded terminal binary run
   ```
4. In Obsidian, open *Settings > Community plugins*, turn off Restricted mode if it's on, and enable **Claude Obsidian Plugin**.
5. Press <kbd>Cmd+Shift+`</kbd> (<kbd>Ctrl+Shift+`</kbd>) to open the terminal. Claude starts in your vault folder.

To update, download the new release and unzip it over the old folder (your settings live in `data.json`, which the zip doesn't touch), then reload Obsidian.

BRAT can't install this plugin: it only fetches `main.js`, `manifest.json` and `styles.css`, and the terminal also needs the native `node-pty` module that the zip carries.

### From source (Linux, or to follow `main`)

Needs Node.js 18+ and a C++ toolchain (Xcode Command Line Tools, build-essential, or Visual Studio Build Tools).

```bash
cd /path/to/your/vault/.obsidian/plugins
git clone https://github.com/mvacaporale/claude-code-terminal.git
cd claude-code-terminal
npm install --legacy-peer-deps
npm run rebuild:electron
npm run build
```

Restart Obsidian and enable it in *Settings > Community plugins*. On macOS a from-source checkout on `main` updates itself each time Obsidian launches (see "Auto-update on the Mac"); check out a tag or another branch to stop that.

### Electron Version Note

The `rebuild:electron` script targets Electron 37.10.2. If your Obsidian runs a different one, find it in the developer console (<kbd>Cmd+Option+I</kbd>) with `process.versions.electron` and pass it:

```bash
npm run rebuild:electron -- -v YOUR_ELECTRON_VERSION
```

## Recommended setup

What works well, beyond the defaults:

- **Give Claude vault instructions.** Copy `examples/CLAUDE.md` to your vault root and edit it to match how you organise notes (see "Claude Code Setup" below).
- **Decide on permissions.** `examples/settings.local.json` allows every tool, including any shell command, with no prompts. That's convenient in a vault you back up, but pick narrower rules if you'd rather approve commands.
- **Keep auto-launch and session restore on** (the defaults), so each tab reopens its own conversation after a restart.
- **Highlights**: selecting text in the terminal highlights it (and copies it); the *Save terminal highlights to file* command writes them to a note under the *Highlight save path* setting.
- **Don't restart Obsidian from inside a Claude session** (for example asking Claude in a terminal to relaunch it). Older versions then ran every tab as a sub-session that was never saved; this version strips those variables, but it's still the one thing to avoid.
- **Feedback button**: off until you set your own private repo and token (see "Feedback"). Leave it unset if you don't need it.

## Usage

### Toggle Terminal

**Easiest:** `Cmd+P` (Mac) or `Ctrl+P` (Windows/Linux) → type "Claude" → select command

Or use:
- **Hotkey**: <kbd>Cmd+Shift+`</kbd> (Mac) / <kbd>Ctrl+Shift+`</kbd> (Windows/Linux)
- **Ribbon**: Terminal icon in left sidebar

### Floating Window Controls

| Button | Action |
|--------|--------|
| + | Clear terminal |
| Panel icon | Dock to right sidebar |
| - | Hide (terminal keeps running) |
| x | Close and terminate session |

### Sidebar Mode

When docked in the right sidebar, use the "..." menu for:
- **Undock to floating window** - Return to floating mode
- **Clear terminal** - Clear the screen

## Tab bar buttons

By default the tab bar shows just **+** and a **⋯** menu. The menu holds highlighting (a dot on ⋯ means it's on), side by side, fork, recent sessions, *Open a session started elsewhere*, and feedback (a round speech bubble, the same as in the miciato app). The bottom of that menu switches layouts: **+ and a ⋯ menu**, **all, shown on hover**, or **all, always shown**. With all buttons shown, right-click any of them to switch back. The same choice is in settings under *Tab bar buttons*.

## Forking

Fork a tab to continue its conversation in a new tab, leaving the original as it was. Use **⋯ → Fork this session** for the active tab, or right-click any tab and pick **Fork into a new tab**. Claude tabs fork with `claude --resume <id> --fork-session` and Codex tabs with `codex fork <id>`. The fork runs on the same machine as the original, so a fork of a remote tab also runs on the remote host. A tab can be forked once its conversation id is known, which is after the first message.

## Side by side

Show two tabs at once, Claude or Codex in either pane: choose **⋯ → Side by side** (or the columns button with all buttons shown; pairs the current tab with its neighbour), or right-click any tab and choose **Open side by side**. Click into either pane to make it the active tab; picking a tab outside the pair swaps it into the active side. Click the button again, or right-click a paired tab and choose **Close side by side**, to go back to one tab.

## Resuming tabs

Each tab remembers its conversation id and reopening or restoring the tab resumes that conversation: Claude tabs read it from `~/.claude/sessions/<pid>.json` shortly after launch and run `claude --resume <id>`; Codex tabs find their rollout file in `~/.codex/sessions/` (it appears after the first message) and run `codex resume <id>`. A tab whose id was never captured starts a fresh conversation instead of guessing with `claude --continue`. Only the first tab of a brand-new window continues the most recent conversation.

**Sessions started elsewhere:** right-click the **+** and choose **Open a session started elsewhere…** (or run the command of the same name) to pick up a Claude or Codex conversation you started in a separate terminal. It lists the last 14 days of sessions in the vault folder, on this computer and on the remote host, newest first, with Codex's thread name or the first thing you typed; sessions already in a tab are left out. Type to filter, or paste the start of a session id. The pick opens in a tab where it ran and resumes it (`claude --resume <id>` / `codex resume <id>`). Close it in the other terminal first so it doesn't run in two places.

The plugin strips Claude session variables (`CLAUDECODE`, `CLAUDE_CODE_SESSION_ID`, `CLAUDE_CODE_CHILD_SESSION`, ...) from each tab's environment. Without that, an Obsidian started from inside a Claude session (say, an agent restarting it) passes them on, every tab runs as a child of that old session, and its conversation is never saved or resumable.

## Configuration

Open Settings > Claude Obsidian Plugin:

| Setting | Description | Default |
|---------|-------------|---------|
| Shell path | Path to shell executable | `/bin/zsh` (macOS/Linux) or `powershell.exe` (Windows) |
| Auto-launch Claude | Run `claude` command on terminal open | Enabled |
| Font size | Terminal font size | 13px |
| Remote host | SSH destination for remote sessions | Empty (disabled) |
| Remote working directory | Directory Claude and Codex run in on the remote (`~/` works) | Empty |
| Open new tabs on the remote host | Plain **+** opens Claude on the remote host and Shift-click **+** opens Codex there; local tabs are in the **+** right-click menu | On (when a remote host is set) |
| Tab bar buttons | `+ and a ⋯ menu`, `All, shown on hover` or `All, always shown` (also switchable from the tab bar) | + and a ⋯ menu |
| Connect with mosh | Use mosh instead of ssh for new remote tabs (ssh if mosh is missing) | On |
| Feedback repo | `owner/name` of the private repo feedback is filed into | Empty (feedback off) |
| Feedback GitHub token | Fine-grained token for that repo only | Empty (feedback off) |

## Remote Sessions

You can run Claude Code on a remote machine (e.g. an always-on server holding a synced copy of your vault) instead of locally.

**Requirements on the remote:** the `claude` CLI installed and logged in, `tmux`, and key-based SSH access (connecting must not prompt for a password). Your local shell must be POSIX-compatible (zsh/bash — fish is not supported for remote sessions). Setting up an alias in `~/.ssh/config` is the easiest way to configure the connection.

**Setup:** fill in *Remote host* (an ssh alias or `user@host`) and *Remote working directory* in the plugin settings.

**Creating a remote session:** with *Open new tabs on the remote host* on (the default), the **+** button opens Claude on the remote host and Shift-click **+** opens Codex there. Right-click **+** for local sessions. With the setting off, **+** opens local Claude and Shift-click opens local Codex. Remote tabs show a small server icon.

**Moving a tab:** right-click a tab and choose **Move to \<host\>** or **Move to this computer**. The conversation moves with it: the plugin copies the transcript (Claude's `~/.claude/projects/…` file or Codex's rollout) to the other side and resumes it there, in the same tab position. What doesn't move: files that exist on only one side, anything running in the old tab, and its scrollback. Moving a remote tab away stops its tmux session.

**Colors:** remote tabs run with 24-bit color (`tmux -T RGB`, `COLORTERM=truecolor`, `CLAUDE_CODE_TMUX_TRUECOLOR=1`), tell Claude whether Obsidian is light or dark (`COLORFGBG`), and hide tmux's status bar. Claude follows that hint only with its theme on **Auto**: if a remote tab still looks dark on a light theme, run `/theme` there and pick Auto once. tmux sessions started before this change keep their old colors until they're recreated.

**Lifecycle:** each remote tab runs inside a named tmux session on the remote, so:
- Closing the tab (x) only **detaches** — Claude keeps running on the remote.
- Reopening (via the history dropdown or automatic restore on Obsidian reload) **reattaches** with scrollback and in-flight work intact.
- To actually stop one, right-click the tab and choose **Kill remote session**.
- If the remote machine rebooted, reopening recreates the session with `claude --resume`, continuing the same conversation.

**Typing lag:** with plain ssh every keystroke makes a round trip before it appears. *Connect with mosh* (on by default) echoes typing locally: new remote tabs connect with `mosh` (and reconnect by themselves after sleep or a network change). It needs `mosh` on this Mac (`brew install mosh`) and on the remote, with UDP 60000–61000 reachable (fine over Tailscale); without a local `mosh` the tab falls back to ssh. Scrollback then lives in tmux (Ctrl-b [) rather than in the tab.

## Codex tabs

Shift-click the **+** (remote host) or right-click it and choose **New local Codex session** / **New Codex session on \<host\>** to run the [Codex CLI](https://github.com/openai/codex) in a tab instead of Claude. New Codex tabs are named "Codex N". They need `codex` installed and signed in where they run (`npm i -g @openai/codex`, then `codex login`).

- Remote Codex tabs work like remote Claude tabs: they run in tmux on the remote (named `obs-codex-…`), survive closing the tab or the laptop, and can be attached from anywhere, e.g. a phone: `ssh <host>`, `tmux ls`, `tmux attach -t obs-codex-…`. Remote Claude tabs are `obs-…`.
- Codex tabs are restored on reload and resume their own conversation by id (`codex resume <id>`), like Claude tabs; renamed Codex tabs appear in session history. A tab whose id wasn't found yet (no message sent) falls back to `codex resume --last` locally.
- Saving threads to a note includes Codex tabs: their rollout is archived with the note and rendered with a "◆ Codex" heading.
- Fork works for Codex too (`codex fork <id>`), and split view can show a Codex tab beside a Claude tab.

## Feedback

The speech-bubble button (tab bar, ribbon, or the *Send feedback* command) opens a box for a note plus up to three screenshots. Each submission becomes a GitHub issue labelled `feedback` in a **private** feedback repo you own (this plugin's repo is public, so its own issues would be public). Screenshots are committed to that repo's `feedback-screenshots` branch (created on first use). Nothing is written to the vault.

Feedback is off until a repo and token are set, so other people running this plugin can't file into your inbox. To set it up:

1. Create a private repo for the inbox, e.g. `you/claude-code-terminal-feedback`.
2. Create a [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new) with access to **only** that repo and the permissions *Issues: Read and write* and *Contents: Read and write*.
3. In *Settings > Claude Obsidian Plugin*, set *Feedback repo* to that repo and paste the token into *Feedback GitHub token*. The token is stored in the plugin's `data.json`.

If a send fails (offline, bad token), the box stays open with your text so you can retry.

## Letting Claude drive the plugin

Claude, running in a local tab, can open a new tab with a prompt (to hand off a task) or file feedback itself. On load the plugin installs a skill at `<vault>/.claude/skills/obsidian-terminal/SKILL.md` (overwritten when it changes) that teaches Claude two links:

- `obsidian://claude-new-tab?token=…&name=…&prompt=…` opens a new tab, starts a fresh `claude` and submits the prompt.
- `obsidian://claude-feedback?token=…&text=…` files the text as a feedback issue (needs the feedback token above).

Each link must carry the install's secret token, generated once into `data.json` and passed to each tab as `$CLAUDE_TERMINAL_TOKEN`, so links on web pages or in notes can't trigger them. After each link the plugin writes a JSON receipt to `$CLAUDE_TERMINAL_RECEIPT` (`ok`, plus the issue `url` for feedback, or a `reason`). Tabs opened before this feature existed need a restart to get the token. Remote tabs don't have it.

## Claude Code Setup

For the best experience with Claude Code in your vault, copy the example files from the `examples/` folder:

### 1. Create a CLAUDE.md file (recommended)

Copy `examples/CLAUDE.md` to your vault root. This gives Claude Code instructions for:
- Thorough file searching (handles emoji prefixes, special characters)
- Preserving heading structure when editing
- Archiving instead of deleting files
- Understanding your vault conventions

```bash
cp examples/CLAUDE.md /path/to/your/vault/CLAUDE.md
```

### 2. Configure default permissions (recommended)

Copy `examples/settings.local.json` to `.claude/` in your vault root:

```bash
mkdir -p /path/to/your/vault/.claude
cp examples/settings.local.json /path/to/your/vault/.claude/settings.local.json
```

This grants Claude Code full access to your vault without permission prompts.

## Development

```bash
# Watch mode (auto-rebuild on changes)
npm run dev

# Production build
npm run build

# Rebuild native modules
npm run rebuild:electron
```

### Auto-update on the Mac

Obsidian loads this plugin straight from the Mac's checkout, so "deploying" means that checkout
pulls `main` and rebuilds. Each time Obsidian launches or reloads, the plugin runs
`scripts/mac-autoupdate.sh` in the background (`src/self-update.ts`); when it built something new, a
notice says to reload Obsidian once more to use it. It only updates when the checkout is on `main`
with no local changes (otherwise it logs "skipping"). Log: `~/Library/Logs/claude-code-terminal-autoupdate.log`.

### Screenshots without a Mac

`npm run screenshot` runs the plugin in a real Obsidian on Linux, headless, and saves PNGs to
`screenshots/` (gitignored). It downloads the Obsidian AppImage once (cached in
`~/.cache/obsidian-screenshot`), builds the plugin and node-pty, opens a throwaway vault with the
plugin enabled and a stub `claude` on PATH, then drives the UI with Playwright over the DevTools port.
The default scenario (`scripts/screenshot-scenario.mjs`) shoots one tab, two tabs, side by side, and
the tab menu; copy it and pass `--scenario path/to/yours.mjs` to shoot something else (`--out DIR`
changes the output folder). Needs Xvfb, Playwright, a C++ toolchain, and network access to GitHub
releases. node-pty is built against Node's own headers, which works because it uses N-API, so the
Electron headers aren't needed.

`scripts/tabbar-scenario.mjs` checks split view with Codex beside Claude, forking Codex and remote tabs, and the button layouts. `scripts/outside-scenario.mjs` does the same for *Open a session started elsewhere*. `scripts/remote-scenario.mjs` tests remote tabs end to end: remote-by-default, Codex ids, moving
tabs both ways, plugin reload and a remote reboot. It runs against a fake remote box on the same
Linux machine (`sudo bash scripts/remote-test-setup.sh`: sshd, a `remote` user as ssh host
`testbox`, mosh, and the fake `claude`/`codex` CLIs in `scripts/fake-*`). See the top of the
scenario file for the command.


```
claude-terminal/
├── src/
│   ├── main.ts             # Plugin entry: views, commands, settings
│   ├── feedback-modal.ts   # Feedback box (text + screenshots)
│   ├── feedback-github.ts  # Files feedback as a GitHub issue
│   └── …                   # Terminal, sessions, highlights, threads
├── scripts/            # Mac auto-update, headless screenshots
├── tests/              # vitest unit tests (npm test)
├── manifest.json       # Obsidian plugin manifest
├── package.json        # Dependencies & scripts
├── esbuild.config.mjs  # Build configuration
├── tsconfig.json       # TypeScript config
├── styles.css          # Plugin styles
└── main.js             # Built output (generated)
```

## Troubleshooting

### "Error: Failed to start terminal"

The node-pty native module may not be compiled for your Electron version:

```bash
npm run rebuild:electron
```

### Terminal shows garbled characters

Ensure styles.css is loaded. The plugin includes required xterm.js styles.

### Claude command not found

Make sure Claude Code is installed and in your PATH:

```bash
# Check if claude is available
which claude

# If not, install it
npm install -g @anthropic-ai/claude-code
```

### Permission prompts keep appearing

Add the specific commands to your `.claude/settings.local.json` permissions array, or select "Yes, and always allow" when prompted.

### Tabs reopen the wrong conversation, or `claude --resume` can't find a session

Update the plugin (see "Resuming tabs" above for what changed). Sessions started in a tab while the old version ran under an inherited Claude environment were never written to disk, so they can't be recovered; tabs saved without an id open fresh from now on.

## Credits

- [xterm.js](https://xtermjs.org/) - Terminal emulator
- [node-pty](https://github.com/microsoft/node-pty) - PTY bindings
- Inspired by [obsidian-terminal-sidebar](https://github.com/deltartificial/obsidian-terminal-sidebar)

## License

MIT License - see [LICENSE](LICENSE) for details.
