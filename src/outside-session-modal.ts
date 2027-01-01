import { App, Notice, SuggestModal } from "obsidian";
import type { OutsideSession } from "./outside-sessions";

export interface OutsideChoice extends OutsideSession {
  /** Remote host name, or null for this computer. */
  host: string | null;
}

function ago(ms: number, now: number): string {
  const m = Math.max(0, Math.round((now - ms) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/**
 * Pick a Claude or Codex session started outside the plugin (e.g. in a separate
 * terminal) and open it in a tab. Lists load in the background: this computer
 * first, then the remote host. Typing a session id filters to it.
 */
export class OutsideSessionModal extends SuggestModal<OutsideChoice> {
  private items: OutsideChoice[] = [];
  private loading = 0;

  constructor(app: App, loaders: Promise<OutsideChoice[]>[], private onPick: (c: OutsideChoice) => void) {
    super(app);
    this.setPlaceholder("Sessions started elsewhere in this vault folder: type to filter, or paste a session id");
    this.setInstructions([
      { command: "↵", purpose: "open in a tab" },
      { command: "", purpose: "Close it in the other terminal first, so it doesn't run in two places" },
    ]);
    this.emptyStateText = "Looking for sessions…";
    this.loading = loaders.length;
    for (const l of loaders) {
      l.then((found) => { this.items.push(...found); })
        .catch(() => undefined)
        .finally(() => {
          this.loading--;
          this.items.sort((a, b) => b.updatedAt - a.updatedAt);
          if (!this.loading) this.emptyStateText = "No sessions from the last 14 days that aren't already in a tab.";
          // Re-run the query so new results show up.
          this.inputEl.dispatchEvent(new Event("input"));
        });
    }
  }

  getSuggestions(query: string): OutsideChoice[] {
    const q = query.trim().toLowerCase();
    if (!q) return this.items;
    return this.items.filter((s) => s.id.includes(q) || s.title.toLowerCase().includes(q) || (s.host ?? "this computer").toLowerCase().includes(q) || s.agent.includes(q));
  }

  renderSuggestion(s: OutsideChoice, el: HTMLElement) {
    el.createDiv({ text: s.forkOf ? `${s.title} (fork)` : s.title });
    el.createEl("small", {
      cls: "claude-outside-session-meta",
      text: `${s.agent === "codex" ? "Codex" : "Claude"} · ${s.host ?? "this computer"} · ${ago(s.updatedAt, Date.now())} · ${s.id.slice(0, 8)}${s.forkOf ? ` · fork of ${s.forkOf.slice(0, 8)}` : ""}`,
    });
  }

  onChooseSuggestion(s: OutsideChoice) {
    new Notice(`Opening “${s.title}” (${s.agent === "codex" ? "Codex" : "Claude"}, ${s.host ?? "this computer"}).`);
    this.onPick(s);
  }
}
