import type { IPty } from "node-pty";

/**
 * Every live pty the plugin opened. A pty's master fd belongs to Obsidian's
 * renderer process, which survives "Reload app" and plugin reloads, so a pty
 * that is only sent SIGHUP (kill) can stay open for as long as Obsidian runs:
 * its fd is freed only once every process holding the terminal exits. macOS
 * allows 511 ptys in total, and a month of leaks used them all up
 * ("posix_spawnp failed" in every app). So we close them explicitly.
 */
const live = new Set<IPty>();

export function trackPty(pty: IPty): void {
  live.add(pty);
  pty.onExit(() => live.delete(pty));
}

/** Close one pty's master fd and hang up its whole process group. */
export function closePty(pty: IPty): void {
  live.delete(pty);
  try {
    process.kill(-pty.pid, "SIGHUP"); // the shell leads its own group: reaches claude/ssh/mosh too
  } catch { /* already gone */ }
  const withDestroy = pty as IPty & { destroy?: () => void };
  try {
    if (typeof withDestroy.destroy === "function") withDestroy.destroy(); // closes the master fd
    else pty.kill();
  } catch { /* already closed */ }
}

/** Close every pty still open (plugin unload, window reload). */
export function closeAllPtys(): void {
  for (const pty of [...live]) closePty(pty);
}

export function livePtyCount(): number {
  return live.size;
}
