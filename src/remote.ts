import { exec } from "child_process";
import { listRemoteOutsideSessions, type OutsideSession } from "./outside-sessions";
import type { RemoteInfo } from "./types";
import { buildRemoteCodexProbeScript, parseRemoteCodexProbe } from "./codex-session";

/**
 * SSH/tmux specifics for remote sessions. A remote tab is a local PTY
 * running `ssh -t <host>` attached to a named tmux session on the box,
 * so the terminal wiring (xterm, resize via SIGWINCH) is unchanged —
 * only the launch command and session-ID detection differ.
 */

const SSH_OPTS = "-o BatchMode=yes -o ConnectTimeout=5";

/** POSIX single-quote, safe at both the local- and remote-shell layers. */
export function shellQuote(s: string): string {
  return "'" + s.replace(/'/g, "'\\''") + "'";
}

/**
 * The remote working directory as a shell word for the remote shell. A leading
 * `~` becomes `"$HOME"` (single quotes would keep it literal, and tmux would
 * then start in the home folder instead).
 */
export function remoteDir(p: string): string {
  if (p === "~") return '"$HOME"';
  if (p.startsWith("~/")) return `"$HOME"/${shellQuote(p.slice(2))}`;
  return shellQuote(p);
}

/**
 * Stable tmux session name for one tab. Only [a-z0-9-]: tmux targets
 * treat '.' and ':' as pane/window separators.
 */
export function makeTmuxName(agent: "claude" | "codex" = "claude"): string {
  const rand = Math.random().toString(36).slice(2, 6);
  // Codex tabs get their own prefix so `tmux ls` (e.g. from a phone) shows which agent runs where.
  return `${agent === "codex" ? "obs-codex" : "obs"}-${Date.now().toString(36)}-${rand}`;
}

/**
 * The single command written into the local PTY for a remote session.
 * `tmux new-session -A` covers every case: creates the session running
 * claude on first open; attaches (ignoring the command) when the session
 * already exists; recreates with `claude --resume` after a box reboot.
 * The trailing `exec bash -l` keeps the pane alive after claude exits.
 */
export function buildRemoteLaunchCommand(
  remote: RemoteInfo,
  claudeSessionId?: string | null,
  agent: "claude" | "codex" = "claude",
  useMosh = false,
  darkTheme = false,
  fork = false,
): string {
  const safeId = claudeSessionId && /^[0-9a-fA-F-]+$/.test(claudeSessionId) ? claudeSessionId : null;
  // With a known id both agents resume that conversation (after a reboot, or a tab moved here).
  // A fork copies it into a new conversation instead, leaving the original as it was.
  const claudeCmd = agent === "codex"
    ? (safeId ? (fork ? `codex fork ${safeId}` : `codex resume ${safeId}`) : "codex")
    : safeId ? (fork ? `claude --resume ${safeId} --fork-session` : `claude --resume ${safeId}`) : "claude";
  const dir = remoteDir(remote.path);
  // tmux silently falls back to $HOME when -c names a missing folder, so the
  // pane also cd's there itself and says so if it can't.
  const inPane = `cd ${dir} || echo "Remote working directory not found: ${remote.path.replace(/["$`\\]/g, "")}"; ${claudeCmd}; exec bash -l`;
  // Colors: -T RGB tells tmux this terminal shows 24-bit color (xterm.js does); Claude Code
  // drops to 256 colors inside tmux unless CLAUDE_CODE_TMUX_TRUECOLOR is set (the logo turned
  // pink). COLORFGBG tells its "Auto" theme whether Obsidian is light or dark (tmux can't).
  // The status bar is hidden: the tab already says what it is. -e applies to new sessions only.
  const remoteCmd =
    `tmux -T RGB new-session -A -s ${remote.tmuxName} ` +
    `-c ${dir} -e COLORTERM=truecolor -e CLAUDE_CODE_TMUX_TRUECOLOR=1 -e ${shellQuote(`COLORFGBG=${colorFgBg(darkTheme)}`)} ` +
    `${shellQuote(inPane)} \\; set-option -t ${remote.tmuxName} status off`;
  const ssh = `ssh -t ${shellQuote(remote.host)} ${shellQuote(remoteCmd)}`;
  if (!useMosh) return `clear && ${ssh}`;
  // mosh echoes typing locally (no round trip per key) and survives sleep and
  // network changes. mosh-server execs the command without a shell, hence sh -c.
  // Falls back to ssh when mosh isn't installed here or can't connect (no mosh-server on the remote).
  // Apps launched from the macOS Dock (Obsidian) give their terminals no LANG,
  // and mosh-client refuses to start without a UTF-8 locale.
  const mosh = `LC_ALL=en_US.UTF-8 mosh ${shellQuote(remote.host)} -- sh -c ${shellQuote(remoteCmd)}`;
  return `clear && if command -v mosh >/dev/null 2>&1; then ${mosh} || { echo "mosh failed, using ssh"; ${ssh}; }; ` +
    `else echo "mosh not found, using ssh (brew install mosh)"; ${ssh}; fi`;
}

/** COLORFGBG for a light or dark background ("fg;bg" in the 16-color palette). */
export function colorFgBg(dark: boolean): string {
  return dark ? "15;0" : "0;15";
}

/** Marks the boundary between PID-based output and the fallback dump. */
const FALLBACK_MARKER = "FALLBACK";
const RECORD_SEP = "\x1e";

/**
 * Remote script for one detection attempt: resolve the tmux pane's PID,
 * then look for a claude child (the pane runs `sh -c 'claude; ...'`, so
 * claude is a child or grandchild of pane_pid) and print its session file.
 * If that fails, dump all session files for client-side fallback filtering.
 */
function buildProbeScript(tmuxName: string): string {
  return [
    `p=$(tmux list-panes -t ${tmuxName} -F '#{pane_pid}' 2>/dev/null | head -1)`,
    `if [ -n "$p" ]; then`,
    `  for c in $(pgrep -P "$p"); do`,
    `    [ -f "$HOME/.claude/sessions/$c.json" ] && { cat "$HOME/.claude/sessions/$c.json"; exit 0; }`,
    `    for g in $(pgrep -P "$c"); do`,
    `      [ -f "$HOME/.claude/sessions/$g.json" ] && { cat "$HOME/.claude/sessions/$g.json"; exit 0; }`,
    `    done`,
    `  done`,
    `fi`,
    `echo ${FALLBACK_MARKER}`,
    `for f in "$HOME"/.claude/sessions/*.json; do printf '${RECORD_SEP}'; cat "$f"; done`,
  ].join("\n");
}

interface RemoteSessionFile {
  sessionId?: string;
  startedAt?: number;
  cwd?: string;
}

function parseSessionJson(raw: string): RemoteSessionFile | null {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

/**
 * One detection attempt over SSH. Resolves the claude session ID or null
 * on any failure (unreachable host, no session file yet) — never throws,
 * so the bounded polling loop just runs out of attempts and gives up.
 */
export function probeRemoteSessionId(remote: RemoteInfo, launchTime: number): Promise<string | null> {
  return new Promise((resolve) => {
    const cmd = `ssh ${SSH_OPTS} ${shellQuote(remote.host)} ${shellQuote(buildProbeScript(remote.tmuxName))}`;
    exec(cmd, { timeout: 8000 }, (err, stdout) => {
      if (err || !stdout) { resolve(null); return; }

      const markerIdx = stdout.indexOf(FALLBACK_MARKER);
      if (markerIdx === -1) {
        resolve(parseSessionJson(stdout)?.sessionId ?? null);
        return;
      }

      // Fallback: newest session started in the remote working dir after
      // launch. 60s allowance covers local/remote clock skew.
      const candidates = stdout
        .slice(markerIdx + FALLBACK_MARKER.length)
        .split(RECORD_SEP)
        .map(parseSessionJson)
        .filter((d): d is RemoteSessionFile =>
          !!d?.sessionId && !!d.startedAt &&
          d.startedAt > launchTime - 60_000 &&
          !!d.cwd?.startsWith(remote.path)
        )
        .sort((a, b) => (b.startedAt ?? 0) - (a.startedAt ?? 0));
      resolve(candidates[0]?.sessionId ?? null);
    });
  });
}

/** One Codex detection attempt over SSH; null on any failure. */
export function probeRemoteCodexId(remote: RemoteInfo, launchTime: number, claimed: Set<string>): Promise<string | null> {
  return new Promise((resolve) => {
    const cmd = `ssh ${SSH_OPTS} ${shellQuote(remote.host)} ${shellQuote(buildRemoteCodexProbeScript(remote.tmuxName))}`;
    exec(cmd, { timeout: 10000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) { resolve(null); return; }
      resolve(parseRemoteCodexProbe(stdout, remote.path, launchTime, claimed));
    });
  });
}

/**
 * Remote shell snippet that sets $f to where a transcript lives (or goes) on the box:
 * Claude's ~/.claude/projects/<encoded cwd>/<id>.jsonl (cwd resolved like Claude does),
 * or Codex's rollout for the id (found by name; `dateDir/name` when writing a new one).
 */
export function remoteTranscriptVar(agent: "claude" | "codex", remote: RemoteInfo, id: string, rolloutRel?: string): string {
  const safe = id.replace(/[^0-9a-fA-F-]/g, "");
  if (agent === "claude") {
    return `d=$(cd ${remoteDir(remote.path)} 2>/dev/null && pwd -P) || exit 3; ` +
      `f="$HOME/.claude/projects/$(printf %s "$d" | sed 's/[^a-zA-Z0-9]/-/g')/${safe}.jsonl"`;
  }
  const rel = rolloutRel ? shellQuote(rolloutRel) : "''";
  return `f=$(find "$HOME/.codex/sessions" -name 'rollout-*${safe}.jsonl' 2>/dev/null | head -1); ` +
    `[ -n "$f" ] || f="$HOME/.codex/sessions/"${rel}`;
}

/** Stream a local file into the transcript's place on the box. */
export function pushTranscript(remote: RemoteInfo, agent: "claude" | "codex", id: string, localFile: string,
                               rolloutRel?: string): Promise<void> {
  const script = `${remoteTranscriptVar(agent, remote, id, rolloutRel)}; mkdir -p "$(dirname "$f")" && cat > "$f"`;
  return new Promise((resolve, reject) => {
    exec(`ssh ${SSH_OPTS} ${shellQuote(remote.host)} ${shellQuote(script)} < ${shellQuote(localFile)}`,
      { timeout: 60000 }, (err) => (err ? reject(err) : resolve()));
  });
}

/** Read a transcript off the box; also says where it was (for Codex, its date folder). */
export function pullTranscript(remote: RemoteInfo, agent: "claude" | "codex", id: string):
  Promise<{ data: string; remotePath: string }> {
  const script = `${remoteTranscriptVar(agent, remote, id)}; [ -f "$f" ] || exit 4; echo "$f"; cat "$f"`;
  return new Promise((resolve, reject) => {
    exec(`ssh ${SSH_OPTS} ${shellQuote(remote.host)} ${shellQuote(script)}`,
      { timeout: 60000, maxBuffer: 256 * 1024 * 1024 }, (err, stdout) => {
        if (err) { reject(err); return; }
        const nl = stdout.indexOf("\n");
        resolve({ remotePath: stdout.slice(0, nl), data: stdout.slice(nl + 1) });
      });
  });
}

/** Kill the remote tmux session, resolving when done (errors ignored: it may be gone already). */
export function killRemoteTmuxSessionAsync(remote: RemoteInfo): Promise<void> {
  return new Promise((resolve) => killRemoteTmuxSession(remote, () => resolve()));
}

/** Kill the remote tmux session (and whatever runs inside it). */
export function killRemoteTmuxSession(remote: RemoteInfo, cb: (err: Error | null) => void): void {
  const cmd = `ssh ${SSH_OPTS} ${shellQuote(remote.host)} ${shellQuote(`tmux kill-session -t ${remote.tmuxName}`)}`;
  exec(cmd, { timeout: 10000 }, (err) => cb(err ?? null));
}

/** Claude/Codex sessions started outside the plugin in the remote working directory; [] on any failure. */
export function listRemoteOutside(host: string, remotePath: string, open: Set<string>): Promise<OutsideSession[]> {
  return listRemoteOutsideSessions(host, remoteDir(remotePath), open, SSH_OPTS, shellQuote);
}
