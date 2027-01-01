import { exec } from "child_process";
import { promises as fsp } from "fs";
import * as path from "path";
import { codexIdFromPath, parseRolloutMeta } from "./codex-session";
import { encodeProjectDir } from "./claude-threads";

/**
 * Sessions started outside the plugin (a Claude or Codex run in a separate
 * terminal) in the vault folder, so a tab can pick one up and resume it.
 * Local files are read with fs; the remote host is read with one ssh call
 * (GNU find/stat, i.e. a Linux box). Parsing is shared and pure.
 */

export interface OutsideSession {
  agent: "claude" | "codex";
  id: string;
  /** Thread name when the agent keeps one, else the first thing the user typed. */
  title: string;
  /** ms since epoch, last write */
  updatedAt: number;
  cwd: string;
  /** Codex: the session this one was forked from. */
  forkOf?: string;
}

/** Look this far back. */
export const OUTSIDE_DAYS = 14;
/** Bytes read from the start of each file: enough for Codex's long session_meta line and the first prompt. */
const HEAD_BYTES = 256 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function oneLine(s: string, max = 80): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? t.slice(0, max - 1) + "…" : t;
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content.map((c) => (c && typeof c === "object" && typeof (c as { text?: unknown }).text === "string" ? (c as { text: string }).text : "")).join(" ");
  }
  return "";
}

/** Prompts that are really harness text, not something the user typed. */
function isHarnessText(t: string): boolean {
  return /^\s*(<environment_context>|<user_instructions>|# AGENTS\.md|<command-|<local-command|<system-reminder>|Caveat:)/.test(t);
}

const normDir = (s: string) => s.replace(/\/+$/, "");
/** True when `cwd` is the vault folder or inside it. */
export function inFolder(cwd: string, folder: string): boolean {
  const c = normDir(cwd), f = normDir(folder);
  return !!f && (c === f || c.startsWith(f + "/"));
}

/** Parse the head of a Codex rollout. `names` maps ids to Codex thread names (session_index.jsonl). */
export function parseCodexHead(file: string, head: string, updatedAt: number, names: Map<string, string>): OutsideSession | null {
  const lines = head.split("\n");
  // The file name carries the session's own id. A fork's rollout also holds its parent's history,
  // parent session_meta included, so don't trust the first line for the id.
  const first = parseRolloutMeta(lines[0] ?? "");
  const id = codexIdFromPath(file) ?? first?.id;
  if (!id) return null;
  let meta = first?.id === id ? first : null;
  let forkOf: string | undefined;
  for (const line of lines) {
    if (!line.includes('"session_meta"')) continue;
    const m = parseRolloutMeta(line);
    if (m?.id !== id) continue;
    meta = m;
    try {
      const p = (JSON.parse(line) as { payload?: Record<string, unknown> }).payload ?? {};
      const f = p.forked_from_id ?? p.forked_from ?? p.parent_id;
      if (typeof f === "string" && f) forkOf = f.toLowerCase();
    } catch { /* ignore */ }
    break;
  }
  if (!forkOf && first && first.id !== id) forkOf = first.id;
  meta = meta ?? first;
  let title = names.get(id) ?? "";
  if (!title) {
    for (const line of lines.slice(1)) {
      let d: { type?: string; payload?: { type?: string; role?: string; content?: unknown; message?: unknown } };
      try { d = JSON.parse(line); } catch { continue; }
      let t = "";
      if (d.type === "response_item" && d.payload?.type === "message" && d.payload.role === "user") t = textOf(d.payload.content);
      else if (d.type === "event_msg" && d.payload?.type === "user_message") t = textOf(d.payload.message);
      if (t.trim() && !isHarnessText(t)) { title = t; break; }
    }
  }
  return { agent: "codex", id, title: oneLine(title) || "(no messages yet)", updatedAt, cwd: meta?.cwd ?? "", ...(forkOf ? { forkOf } : {}) };
}

/** Parse the head of a Claude transcript (~/.claude/projects/<dir>/<id>.jsonl). */
export function parseClaudeHead(file: string, head: string, updatedAt: number): OutsideSession | null {
  const id = path.basename(file, ".jsonl");
  if (!UUID_RE.test(id)) return null;
  let title = "", named = "", cwd = "";
  for (const line of head.split("\n")) {
    let d: { type?: string; cwd?: unknown; summary?: unknown; customTitle?: unknown; isMeta?: unknown; message?: { content?: unknown } };
    try { d = JSON.parse(line); } catch { continue; }
    if (!cwd && typeof d.cwd === "string") cwd = d.cwd;
    if (d.type === "custom-title" && typeof d.customTitle === "string") named = d.customTitle;
    else if (d.type === "summary" && typeof d.summary === "string" && !named) named = d.summary;
    else if (!title && d.type === "user" && !d.isMeta) {
      const t = textOf(d.message?.content);
      if (t.trim() && !isHarnessText(t)) title = t;
    }
  }
  if (!title && !named) return null; // never got a prompt: nothing to resume
  return { agent: "claude", id: id.toLowerCase(), title: oneLine(named || title), updatedAt, cwd };
}

/** Codex thread names: session_index.jsonl lines `{id, thread_name}`; later lines win. */
export function parseCodexNames(index: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const line of index.split("\n")) {
    try {
      const d = JSON.parse(line) as { id?: unknown; thread_name?: unknown };
      if (typeof d.id === "string" && typeof d.thread_name === "string" && d.thread_name.trim()) names.set(d.id.toLowerCase(), d.thread_name.trim());
    } catch { /* skip */ }
  }
  return names;
}

/** Keep sessions in the folder, not already open in a tab, newest first, one per id. */
export function finishList(found: OutsideSession[], folder: string, open: Set<string>): OutsideSession[] {
  const seen = new Set<string>();
  return found
    .filter((s) => !open.has(s.id) && (s.agent === "claude" || inFolder(s.cwd, folder)))
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .filter((s) => (seen.has(s.id) ? false : (seen.add(s.id), true)));
}

async function readHead(file: string): Promise<string> {
  const fh = await fsp.open(file, "r");
  try {
    const buf = Buffer.alloc(HEAD_BYTES);
    const { bytesRead } = await fh.read(buf, 0, HEAD_BYTES, 0);
    return buf.subarray(0, bytesRead).toString("utf8");
  } finally {
    await fh.close();
  }
}

/** Sessions on this computer in `folder` (the vault path), newest first. */
export async function listLocalOutsideSessions(home: string, folder: string, open: Set<string>, now = Date.now()): Promise<OutsideSession[]> {
  const since = now - OUTSIDE_DAYS * 86_400_000;
  const found: OutsideSession[] = [];
  const files = async (dir: string) => {
    try { return (await fsp.readdir(dir)).filter((f) => f.endsWith(".jsonl")).map((f) => path.join(dir, f)); } catch { return []; }
  };
  const recent = async (f: string) => {
    try { const st = await fsp.stat(f); return st.mtimeMs >= since ? st.mtimeMs : 0; } catch { return 0; }
  };

  // Claude: one folder per project.
  for (const f of await files(path.join(home, ".claude", "projects", encodeProjectDir(folder)))) {
    const m = await recent(f);
    if (!m) continue;
    try { const s = parseClaudeHead(f, await readHead(f), m); if (s) found.push(s); } catch { /* unreadable */ }
  }

  // Codex: sessions/YYYY/MM/DD, one folder per day a rollout started in (a resumed one keeps its old folder).
  const codexRoot = path.join(home, ".codex", "sessions");
  let names = new Map<string, string>();
  try { names = parseCodexNames(await fsp.readFile(path.join(home, ".codex", "session_index.jsonl"), "utf8")); } catch { /* none */ }
  const days: string[] = [];
  for (const y of (await fsp.readdir(codexRoot).catch(() => [] as string[])).sort().reverse().slice(0, 2)) {
    for (const mo of (await fsp.readdir(path.join(codexRoot, y)).catch(() => [] as string[])).sort().reverse().slice(0, 3)) {
      for (const d of (await fsp.readdir(path.join(codexRoot, y, mo)).catch(() => [] as string[])).sort().reverse()) days.push(path.join(codexRoot, y, mo, d));
    }
  }
  for (const day of days.slice(0, 60)) {
    for (const f of await files(day)) {
      const m = await recent(f);
      if (!m) continue;
      try { const s = parseCodexHead(f, await readHead(f), m, names); if (s) found.push(s); } catch { /* unreadable */ }
    }
  }
  return finishList(found, folder, open);
}

export const FILE_MARK = "\x1eFILE\t";
export const NAMES_MARK = "\x1eNAMES\n";
export const DIR_MARK = "\x1eDIR\t";

/**
 * Remote shell script: prints the resolved folder, then each recent session file
 * as `FILE<TAB>agent<TAB>mtime<TAB>path` plus its head, then Codex's thread names.
 * `folder` is already a shell expression (remoteDir), so `~` works.
 */
export function buildRemoteListScript(folderExpr: string): string {
  const mins = OUTSIDE_DAYS * 1440;
  return [
    `d=$(cd ${folderExpr} 2>/dev/null && pwd -P) || exit 0`,
    `printf '${DIR_MARK}%s\\n' "$d"`,
    `enc=$(printf '%s' "$d" | sed 's/[^a-zA-Z0-9]/-/g')`,
    `emit() { printf '${FILE_MARK}%s\\t%s\\t%s\\n' "$1" "$(stat -c %Y "$2")" "$2"; head -c ${HEAD_BYTES} "$2"; printf '\\n'; }`,
    `for f in $(find "$HOME/.claude/projects/$enc" -maxdepth 1 -name '*.jsonl' -mmin -${mins} 2>/dev/null); do emit claude "$f"; done`,
    `for f in $(find "$HOME/.codex/sessions" -name 'rollout-*.jsonl' -mmin -${mins} 2>/dev/null); do emit codex "$f"; done`,
    `printf '${NAMES_MARK}'; tail -n 2000 "$HOME/.codex/session_index.jsonl" 2>/dev/null`,
  ].join("\n");
}

/** Parse buildRemoteListScript's output. */
export function parseRemoteList(stdout: string, open: Set<string>): OutsideSession[] {
  const namesAt = stdout.lastIndexOf(NAMES_MARK);
  const names = parseCodexNames(namesAt >= 0 ? stdout.slice(namesAt + NAMES_MARK.length) : "");
  const body = namesAt >= 0 ? stdout.slice(0, namesAt) : stdout;
  const dir = /\x1eDIR\t([^\n]*)/.exec(body)?.[1] ?? "";
  const found: OutsideSession[] = [];
  for (const chunk of body.split(FILE_MARK).slice(1)) {
    const nl = chunk.indexOf("\n");
    const [agent, mtime, file] = chunk.slice(0, nl).split("\t");
    const head = chunk.slice(nl + 1);
    const at = Number(mtime) * 1000 || 0;
    const s = agent === "codex" ? parseCodexHead(file, head, at, names) : agent === "claude" ? parseClaudeHead(file, head, at) : null;
    if (s) found.push(s);
  }
  return dir ? finishList(found, dir, open) : [];
}

/** Sessions on the remote host in its working directory; [] on any failure. */
export function listRemoteOutsideSessions(host: string, folderExpr: string, open: Set<string>,
  sshOpts: string, quote: (s: string) => string): Promise<OutsideSession[]> {
  return new Promise((resolve) => {
    const cmd = `ssh ${sshOpts} ${quote(host)} ${quote(buildRemoteListScript(folderExpr))}`;
    exec(cmd, { timeout: 15000, maxBuffer: 64 * 1024 * 1024 }, (err, stdout) => {
      if (err && !stdout) { resolve([]); return; }
      resolve(parseRemoteList(stdout, open));
    });
  });
}
