import { exec } from "child_process";
import type { RemoteInfo } from "./types";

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
): string {
  const safeId = claudeSessionId && /^[0-9a-fA-F-]+$/.test(claudeSessionId) ? claudeSessionId : null;
  // Codex: a new tmux session starts `codex`; after a reboot the session is gone and
  // `-A` recreates it, so that case can't be told apart here. Both start fresh.
  const claudeCmd = agent === "codex" ? "codex" : safeId ? `claude --resume ${safeId}` : "claude";
  const dir = remoteDir(remote.path);
  // tmux silently falls back to $HOME when -c names a missing folder, so the
  // pane also cd's there itself and says so if it can't.
  const inPane = `cd ${dir} || echo "Remote working directory not found: ${remote.path.replace(/["$`\\]/g, "")}"; ${claudeCmd}; exec bash -l`;
  const remoteCmd =
    `tmux new-session -A -s ${remote.tmuxName} ` +
    `-c ${dir} ` +
    `${shellQuote(inPane)}`;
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

/** Kill the remote tmux session (and whatever runs inside it). */
export function killRemoteTmuxSession(remote: RemoteInfo, cb: (err: Error | null) => void): void {
  const cmd = `ssh ${SSH_OPTS} ${shellQuote(remote.host)} ${shellQuote(`tmux kill-session -t ${remote.tmuxName}`)}`;
  exec(cmd, { timeout: 10000 }, (err) => cb(err ?? null));
}
