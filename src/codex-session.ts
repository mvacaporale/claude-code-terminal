import { exec } from "child_process";
import { promises as fsp } from "fs";
import * as path from "path";

/**
 * Codex session ids. Codex writes each conversation to
 * ~/.codex/sessions/YYYY/MM/DD/rollout-<timestamp>-<uuid>.jsonl, whose first
 * line is a `session_meta` record (id, cwd, timestamp). `codex resume <uuid>`
 * reopens it. The file may only appear once the first message is sent, so
 * tabs keep looking until they find one.
 */

const ROLLOUT_RE = /rollout-[^/]*?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.jsonl$/i;

export const CODEX_SESSIONS_DIR = path.join(process.env.HOME || "", ".codex", "sessions");

/** The session id in a rollout file's name, or null if it isn't one. */
export function codexIdFromPath(p: string): string | null {
  return ROLLOUT_RE.exec(p.trim())?.[1]?.toLowerCase() ?? null;
}

/** sessions/YYYY/MM/DD for a rollout file name (where Codex itself would put it), or null. */
export function rolloutDateDir(fileName: string): string | null {
  const m = /rollout-(\d{4})-(\d{2})-(\d{2})T/.exec(fileName);
  return m ? path.join(m[1], m[2], m[3]) : null;
}

export interface RolloutMeta {
  id: string;
  cwd: string;
  /** ms since epoch */
  startedAt: number;
}

/** Parse a rollout's first line (current `session_meta` shape, or the older flat one). */
export function parseRolloutMeta(firstLine: string): RolloutMeta | null {
  let d: { type?: string; payload?: Record<string, unknown>; id?: unknown; cwd?: unknown; timestamp?: unknown };
  try {
    d = JSON.parse(firstLine);
  } catch {
    return null;
  }
  const p = (d.type === "session_meta" && d.payload ? d.payload : d) as Record<string, unknown>;
  const id = typeof p.id === "string" ? p.id : null;
  const cwd = typeof p.cwd === "string" ? p.cwd : "";
  const ts = typeof p.timestamp === "string" ? Date.parse(p.timestamp) : NaN;
  if (!id) return null;
  return { id: id.toLowerCase(), cwd, startedAt: Number.isNaN(ts) ? 0 : ts };
}

/** Slack for clock skew between the tab's launch and Codex's own timestamp. */
const SKEW_MS = 60_000;

/**
 * Fallback pick when the process's open files can't be read: the newest
 * conversation started in `cwd` after the tab launched that no other tab owns.
 */
export function pickCodexSession(metas: RolloutMeta[], cwd: string, launchedAt: number, claimed: Set<string>): string | null {
  const norm = (s: string) => s.replace(/\/+$/, "");
  const best = metas
    .filter(m => !claimed.has(m.id) && norm(m.cwd) === norm(cwd) && m.startedAt >= launchedAt - SKEW_MS)
    .sort((a, b) => b.startedAt - a.startedAt)[0];
  return best?.id ?? null;
}

// ---- Local ----

function run(cmd: string, timeout = 3000): Promise<string> {
  return new Promise((resolve) => {
    exec(cmd, { timeout }, (err, stdout) => resolve(err ? "" : stdout));
  });
}

async function descendants(rootPid: number, depth = 4): Promise<string[]> {
  const out: string[] = [];
  let level = [String(rootPid)];
  for (let d = 0; d < depth && level.length; d++) {
    const next: string[] = [];
    for (const pid of level) {
      const kids = (await run(`pgrep -P ${pid}`)).split("\n").map(s => s.trim()).filter(Boolean);
      next.push(...kids);
    }
    out.push(...next);
    level = next;
  }
  return out;
}

/** Rollout files a process has open (lsof works on macOS and Linux). */
async function openRollouts(pid: string): Promise<string[]> {
  const out = await run(`lsof -p ${pid} -Fn 2>/dev/null`);
  return out.split("\n").filter(l => l.startsWith("n") && ROLLOUT_RE.test(l)).map(l => l.slice(1));
}

/** Rollout files in the last two days' folders (today's folder can be "yesterday" in UTC). */
async function recentRollouts(dir: string): Promise<string[]> {
  const files: string[] = [];
  const now = Date.now();
  for (const off of [0, 1]) {
    const d = new Date(now - off * 86_400_000);
    for (const dt of [d, new Date(d.getTime() - d.getTimezoneOffset() * 60_000)]) {
      const sub = path.join(dir, String(dt.getUTCFullYear()), String(dt.getUTCMonth() + 1).padStart(2, "0"),
        String(dt.getUTCDate()).padStart(2, "0"));
      try {
        for (const f of await fsp.readdir(sub)) if (ROLLOUT_RE.test(f)) files.push(path.join(sub, f));
      } catch { /* no folder */ }
    }
  }
  return Array.from(new Set(files));
}

async function firstLine(file: string): Promise<string> {
  const fh = await fsp.open(file, "r");
  try {
    const buf = Buffer.alloc(16384);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return buf.subarray(0, bytesRead).toString("utf-8").split("\n")[0];
  } finally {
    await fh.close();
  }
}

/** Probe for a local Codex tab: its process's open rollout, else the newest new one in the vault. */
export function makeLocalCodexProbe(shellPid: number, cwd: string, launchedAt: number, claimed: () => Set<string>,
                                    dir = CODEX_SESSIONS_DIR): () => Promise<string | null> {
  return async () => {
    for (const pid of await descendants(shellPid)) {
      const id = (await openRollouts(pid)).map(codexIdFromPath).find(Boolean);
      if (id) return id;
    }
    const metas: RolloutMeta[] = [];
    for (const f of await recentRollouts(dir)) {
      try {
        const m = parseRolloutMeta(await firstLine(f));
        // The file name is the session's own id (a fork's first line can be its parent's).
        if (m) metas.push({ ...m, id: codexIdFromPath(f) ?? m.id });
      } catch { /* unreadable */ }
    }
    return pickCodexSession(metas, cwd, launchedAt, claimed());
  };
}

/** Full path of a local rollout by session id, or null. */
export async function findLocalRollout(id: string, dir = CODEX_SESSIONS_DIR): Promise<string | null> {
  const safe = id.replace(/[^0-9a-f-]/gi, "");
  if (!safe) return null;
  const out = await run(`find ${JSON.stringify(dir)} -name ${JSON.stringify(`rollout-*${safe}.jsonl`)} 2>/dev/null | head -1`, 8000);
  return out.trim() || null;
}

// ---- Remote (run over ssh; the box is Linux) ----

export const FD_MARK = "FD ";
export const META_MARK = "\x1e";

/**
 * Remote probe script: the rollout a codex process under the tmux pane has
 * open (via /proc), else the first line of every rollout from the last two days.
 */
export function buildRemoteCodexProbeScript(tmuxName: string): string {
  return [
    `p=$(tmux list-panes -t ${tmuxName} -F '#{pane_pid}' 2>/dev/null | head -1)`,
    `if [ -n "$p" ]; then`,
    `  for c in $(pgrep -P "$p") $(for x in $(pgrep -P "$p"); do pgrep -P "$x"; done); do`,
    `    f=$(ls -l /proc/$c/fd 2>/dev/null | grep -o '/[^ ]*rollout-[^ ]*\\.jsonl' | head -1)`,
    `    [ -n "$f" ] && { echo "${FD_MARK}$f"; exit 0; }`,
    `  done`,
    `fi`,
    `echo "HOME=$HOME"`,
    `find "$HOME/.codex/sessions" -name 'rollout-*.jsonl' -mmin -2880 2>/dev/null | while read -r f; do printf '${META_MARK}'; head -n1 "$f"; done`,
  ].join("\n");
}

export function parseRemoteCodexProbe(stdout: string, cwd: string, launchedAt: number, claimed: Set<string>): string | null {
  const fd = stdout.split("\n").find(l => l.startsWith(FD_MARK));
  if (fd) return codexIdFromPath(fd.slice(FD_MARK.length));
  const home = /^HOME=(.*)$/m.exec(stdout)?.[1]?.trim() ?? "";
  if (home && (cwd === "~" || cwd.startsWith("~/"))) cwd = home + cwd.slice(1);
  const metas = stdout.split(META_MARK).map(s => parseRolloutMeta(s.trim())).filter((m): m is RolloutMeta => !!m);
  return pickCodexSession(metas, cwd, launchedAt, claimed);
}
