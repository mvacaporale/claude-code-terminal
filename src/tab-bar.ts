import { Menu, Notice, addIcon, setIcon } from "obsidian";
import type { AgentKind, ClaudeTerminalSettings, ClosedSessionEntry, RemoteInfo, SessionHistoryEntry, TerminalSession } from "./types";
import { formatClosedAgo, removeClosedSession } from "./session-history";

/**
 * Narrow interface the tab bar uses to talk back to its owner
 * (the session manager / plugin) without depending on either directly.
 */
export interface TabBarHost {
  onSwitch(id: string): void;
  onClose(id: string): void;
  onRename(id: string, name: string): void;
  onReorder(fromId: string, toId: string, before: boolean): void;
  /** `remote: true` requests a fresh remote session; a RemoteInfo reattaches an existing one. */
  onNewSession(name?: string, resume?: boolean, claudeSessionId?: string, remote?: RemoteInfo | boolean, agent?: AgentKind): void;
  /** Fork the active session into a new parallel tab. */
  onForkSession(id?: string): void;
  /** Open the in-UI feedback modal. */
  onSendFeedback(): void;
  onKillRemote(id: string): void;
  /** Move a tab between this computer and the remote host, keeping its conversation. */
  onMoveSession(id: string): void;
  onOpenOutsideSession(): void;
  /** A fresh tab where new tabs go by default (the remote host unless turned off). */
  onNewDefaultSession(agent: AgentKind): void;
  onToggleHighlight(): Promise<void>;
  getSessions(): Map<string, TerminalSession>;
  getActiveSessionId(): string | null;
  /** Show this tab beside the active one. */
  onSplit(id: string): void;
  /** Back to one tab at a time. */
  onUnsplit(): void;
  isInSplit(id: string): boolean;
  getSettings(): ClaudeTerminalSettings;
  saveSettings(): Promise<void>;
  refreshAllTabBars?(): void;
}

/** Renders the session tab bar: tabs (switch/rename/close/reorder), action buttons, and the history dropdown. */
/** Round speech bubble, the same feedback icon as the miciato app. */
export const FEEDBACK_ICON = "claude-feedback-bubble";
let feedbackIconAdded = false;
function ensureFeedbackIcon() {
  if (feedbackIconAdded) return;
  feedbackIconAdded = true;
  addIcon(FEEDBACK_ICON, '<path d="M87.5 50a33.3 33.3 0 0 1-48.3 29.6L16.7 83.3l4.2-19.1A33.3 33.3 0 1 1 87.5 50z" fill="none" stroke="currentColor" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>');
}

export type TabBarButtons = "compact" | "hover" | "all";
export const TAB_BAR_LAYOUTS: { id: TabBarButtons; label: string }[] = [
  { id: "compact", label: "Buttons: + and a ⋯ menu" },
  { id: "hover", label: "Buttons: all, shown on hover" },
  { id: "all", label: "Buttons: all, always shown" },
];

export class TerminalTabBar {
  private tabBar: HTMLElement;
  private host: TabBarHost;
  private draggedSessionId: string | null = null;
  private clickTimer: NodeJS.Timeout | null = null;
  private clickedTabId: string | null = null;
  private activeHistoryDropdown: HTMLElement | null = null;
  private historyCloseHandler: ((e: MouseEvent) => void) | null = null;

  constructor(tabBar: HTMLElement, host: TabBarHost) {
    this.tabBar = tabBar;
    this.host = host;
    ensureFeedbackIcon();
  }

  render() {
    const sessions = this.host.getSessions();
    const activeSessionId = this.host.getActiveSessionId();

    // Preserve scroll position across re-renders
    const prevScroll = this.tabBar.querySelector(".claude-terminal-tabs-scroll");
    const savedScrollLeft = prevScroll ? prevScroll.scrollLeft : 0;

    this.tabBar.empty();

    const tabsScroll = this.tabBar.createDiv({ cls: "claude-terminal-tabs-scroll" });

    sessions.forEach((session) => {
      const tab = tabsScroll.createDiv({
        cls: `claude-terminal-tab ${session.id === activeSessionId ? "is-active" : ""}${session.isRestored ? " is-restored" : ""}${session.remote ? " is-remote" : ""}${this.host.isInSplit(session.id) ? " is-split" : ""}`,
      });
      tab.draggable = true;

      // Drag-and-drop reordering
      tab.addEventListener("dragstart", (e) => {
        this.draggedSessionId = session.id;
        tab.addClass("is-dragging");
        if (e.dataTransfer) {
          e.dataTransfer.effectAllowed = "move";
          e.dataTransfer.setData("text/plain", session.id);
        }
      });
      tab.addEventListener("dragend", () => {
        this.draggedSessionId = null;
        tab.removeClass("is-dragging");
        tabsScroll.querySelectorAll(".claude-terminal-tab").forEach(t => {
          t.removeClass("drop-before");
          t.removeClass("drop-after");
        });
      });
      tab.addEventListener("dragover", (e) => {
        if (!this.draggedSessionId || this.draggedSessionId === session.id) return;
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = "move";
        const rect = tab.getBoundingClientRect();
        const before = (e.clientX - rect.left) < rect.width / 2;
        tab.toggleClass("drop-before", before);
        tab.toggleClass("drop-after", !before);
      });
      tab.addEventListener("dragleave", () => {
        tab.removeClass("drop-before");
        tab.removeClass("drop-after");
      });
      tab.addEventListener("drop", (e) => {
        e.preventDefault();
        const fromId = this.draggedSessionId;
        if (!fromId || fromId === session.id) return;
        const rect = tab.getBoundingClientRect();
        const before = (e.clientX - rect.left) < rect.width / 2;
        this.host.onReorder(fromId, session.id, before);
      });

      if (session.remote) {
        const remoteIcon = tab.createSpan({
          cls: "claude-terminal-tab-remote-icon",
          attr: { "aria-label": `Remote: ${session.remote.host}` },
        });
        setIcon(remoteIcon, "server");
        remoteIcon.title = `Remote session on ${session.remote.host} (tmux: ${session.remote.tmuxName})`;
      }

      const nameSpan = tab.createSpan({ cls: "claude-terminal-tab-name", text: session.name });
      nameSpan.title = session.name; // full name when the label is truncated

      // Click timer: single click = switch, double click = rename
      nameSpan.addEventListener("click", (e) => {
        e.stopPropagation();
        if (this.clickedTabId === session.id && this.clickTimer) {
          // Double click
          clearTimeout(this.clickTimer);
          this.clickTimer = null;
          this.clickedTabId = null;
          this.startRenameTab(session.id, nameSpan);
        } else {
          // First click — wait for possible double
          if (this.clickTimer) clearTimeout(this.clickTimer);
          this.clickedTabId = session.id;
          this.clickTimer = setTimeout(() => {
            this.clickTimer = null;
            this.clickedTabId = null;
            this.host.onSwitch(session.id);
          }, 250);
        }
      });

      // Click on tab background (not name) switches immediately
      tab.addEventListener("click", (e) => {
        if (!(e.target as HTMLElement).closest(".claude-terminal-tab-close") &&
            !(e.target as HTMLElement).closest(".claude-terminal-tab-name")) {
          this.host.onSwitch(session.id);
        }
      });

      // Right-click: side by side, plus detach vs kill for remote tabs
      tab.addEventListener("contextmenu", (e) => {
        e.preventDefault();
        const menu = new Menu();
        let items = 0;
        if (this.host.isInSplit(session.id)) {
          items++;
          menu.addItem((item) =>
            item.setTitle("Close side by side")
              .setIcon("square")
              .onClick(() => this.host.onUnsplit())
          );
        } else if (session.id !== activeSessionId) {
          items++;
          menu.addItem((item) =>
            item.setTitle("Open side by side")
              .setIcon("columns-2")
              .onClick(() => this.host.onSplit(session.id))
          );
        }
        if (session.claudeSessionId) {
          items++;
          menu.addItem((item) =>
            item.setTitle("Fork into a new tab")
              .setIcon("git-fork")
              .onClick(() => this.host.onForkSession(session.id))
          );
        }
        {
          items++;
          const host = this.host.getSettings().remoteHost.trim() || "remote";
          menu.addItem((item) =>
            item.setTitle(session.remote ? "Move to this computer" : `Move to ${host}`)
              .setIcon(session.remote ? "laptop" : "server")
              .onClick(() => this.host.onMoveSession(session.id))
          );
        }
        if (session.remote) {
          items++;
          menu.addItem((item) =>
            item.setTitle("Detach (close tab, keep running)")
              .setIcon("unplug")
              .onClick(() => this.host.onClose(session.id))
          );
          menu.addItem((item) =>
            item.setTitle("Kill remote session")
              .setIcon("trash")
              .setWarning(true)
              .onClick(() => this.host.onKillRemote(session.id))
          );
        }
        if (items > 0) menu.showAtMouseEvent(e);
      });

      // Close button (only if more than 1 session)
      if (sessions.size > 1) {
        const closeBtn = tab.createSpan({ cls: "claude-terminal-tab-close" });
        setIcon(closeBtn, "x");
        closeBtn.addEventListener("click", (e) => {
          e.stopPropagation();
          this.host.onClose(session.id);
        });
      }
    });

    // Action buttons (stay visible even when tabs overflow). How many show is a setting with an
    // in-menu switcher: "compact" = + and a ⋯ menu, "hover" = all, revealed on hover, "all" = the full row.
    const layout = this.host.getSettings().tabBarButtons ?? "compact";
    const actionsWrapper = this.tabBar.createDiv({ cls: `claude-terminal-tab-actions is-${layout}` });
    const ids = Array.from(sessions.keys());
    const splitOn = activeSessionId !== null && this.host.isInSplit(activeSessionId);
    const canSplit = splitOn || ids.length > 1;
    const toggleSplit = () => {
      if (splitOn) return this.host.onUnsplit();
      const i = activeSessionId ? ids.indexOf(activeSessionId) : -1;
      const other = ids[i > 0 ? i - 1 : i + 1];
      if (other) this.host.onSplit(other);
    };
    const activeSession = activeSessionId ? sessions.get(activeSessionId) : null;
    const canFork = !!activeSession?.claudeSessionId;
    const highlightOn = this.host.getSettings().highlightingEnabled;
    const toggleHighlight = async () => { await this.host.onToggleHighlight(); this.render(); };
    const hostSettings = this.host.getSettings();
    const hasHistory = hostSettings.sessionHistory.length > 0 || (hostSettings.recentlyClosed?.length ?? 0) > 0;
    const button = (icon: string, label: string, onClick: (e: MouseEvent, el: HTMLElement) => void, extra = "") => {
      const el = actionsWrapper.createDiv({ cls: `claude-terminal-tab-action ${extra}`.trim(), attr: { "aria-label": label } });
      setIcon(el, icon);
      el.title = label;
      el.addEventListener("click", (e) => { e.stopPropagation(); onClick(e, el); });
      return el;
    };

    if (layout !== "compact") {
      const hl = button("highlighter", highlightOn ? "Highlighting: on (click to disable)" : "Highlighting: off (click to enable)",
        () => void toggleHighlight(), `claude-terminal-highlight-toggle ${highlightOn ? "is-active" : "is-disabled"}`);
      hl.setAttr("aria-label", highlightOn ? "Highlighting: on" : "Highlighting: off");
      if (canSplit) {
        const sp = button("columns-2", splitOn ? "Close side by side" : "Side by side (right-click a tab to choose which)", toggleSplit, splitOn ? "is-active" : "");
        sp.setAttr("aria-label", splitOn ? "Close side by side" : "Side by side");
      }
    }

    // New tab button: click = Claude, shift+click = Codex (both on the remote host by default), right-click = menu
    const newBtn = button("plus", "New session", (e) => this.host.onNewDefaultSession(e.shiftKey ? "codex" : "claude"));
    const defaultWhere = hostSettings.newTabsRemote && hostSettings.remoteHost.trim() && hostSettings.remoteVaultPath.trim()
      ? ` on ${hostSettings.remoteHost.trim()}` : "";
    newBtn.title = `New Claude session${defaultWhere} (shift+click: Codex, right-click: choose)`;
    newBtn.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      const remoteHost = this.host.getSettings().remoteHost.trim();
      const menu = new Menu();
      menu.addItem((item) =>
        item.setTitle("New local session")
          .setIcon("terminal")
          .onClick(() => this.host.onNewSession())
      );
      // Shown even when unconfigured: clicking surfaces the settings Notice,
      // which is how the remote feature gets discovered.
      menu.addItem((item) =>
        item.setTitle(`New session on ${remoteHost || "remote (not configured)"}`)
          .setIcon("server")
          .onClick(() => this.host.onNewSession(undefined, false, undefined, true))
      );
      menu.addSeparator();
      menu.addItem((item) =>
        item.setTitle("New local Codex session")
          .setIcon("bot")
          .onClick(() => this.host.onNewSession(undefined, false, undefined, undefined, "codex"))
      );
      menu.addItem((item) =>
        item.setTitle(`New Codex session on ${remoteHost || "remote (not configured)"}`)
          .setIcon("bot")
          .onClick(() => this.host.onNewSession(undefined, false, undefined, true, "codex"))
      );
      menu.addSeparator();
      menu.addItem((item) =>
        item.setTitle("Open a session started elsewhere…")
          .setIcon("import")
          .onClick(() => this.host.onOpenOutsideSession())
      );
      menu.showAtMouseEvent(e);
    });

    if (layout !== "compact") {
      const fk = button("git-fork", canFork ? "Fork this session into a new tab" : "Fork unavailable (send a first message first)",
        () => { if (canFork) this.host.onForkSession(); }, canFork ? "" : "is-disabled");
      fk.setAttr("aria-label", "Fork session");
      if (hasHistory) button("clock", "Open recent session", (_e, el) => this.showHistoryMenu(el)).setAttr("aria-label", "Recent sessions");
      button(FEEDBACK_ICON, "Send feedback", () => this.host.onSendFeedback());
    } else {
      // Compact: everything else lives in one menu; a dot shows highlighting is on.
      const more = button("more-horizontal", "More", (e, el) => {
        const menu = new Menu();
        menu.addItem((i) => i.setTitle(highlightOn ? "Highlighting on" : "Highlighting off").setIcon("highlighter")
          .setChecked(highlightOn).onClick(() => void toggleHighlight()));
        if (canSplit) menu.addItem((i) => i.setTitle(splitOn ? "Close side by side" : "Side by side").setIcon("columns-2").onClick(toggleSplit));
        menu.addItem((i) => i.setTitle("Fork this session").setIcon("git-fork").setDisabled(!canFork).onClick(() => this.host.onForkSession()));
        if (hasHistory) menu.addItem((i) => i.setTitle("Recent sessions…").setIcon("clock").onClick(() => this.showHistoryMenu(el)));
        menu.addItem((i) => i.setTitle("Open a session started elsewhere…").setIcon("import").onClick(() => this.host.onOpenOutsideSession()));
        menu.addItem((i) => i.setTitle("Send feedback").setIcon(FEEDBACK_ICON).onClick(() => this.host.onSendFeedback()));
        menu.addSeparator();
        this.addLayoutItems(menu);
        const r = el.getBoundingClientRect();
        menu.showAtPosition({ x: r.left, y: r.bottom + 4 });
        void e;
      }, highlightOn ? "has-dot" : "");
      more.setAttr("aria-label", "More actions");
    }
    if (layout !== "compact") {
      // Right-click any button to switch the layout.
      actionsWrapper.addEventListener("contextmenu", (e) => {
        if ((e.target as HTMLElement).closest('[aria-label="New session"]')) return;
        e.preventDefault();
        const menu = new Menu();
        this.addLayoutItems(menu);
        menu.showAtMouseEvent(e);
      });
    }

    // Restore scroll position, then make sure the active tab is visible
    if (savedScrollLeft > 0) {
      tabsScroll.scrollLeft = savedScrollLeft;
    }
    tabsScroll.querySelector(".claude-terminal-tab.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" });

    // Tabs keep their width and the strip scrolls; let a plain mouse wheel scroll it sideways
    tabsScroll.addEventListener("wheel", (e) => {
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      tabsScroll.scrollLeft += e.deltaY;
      e.preventDefault();
    }, { passive: false });
  }

  private startRenameTab(sessionId: string, nameSpan: HTMLElement) {
    const session = this.host.getSessions().get(sessionId);
    if (!session) return;

    const input = document.createElement("input");
    input.type = "text";
    input.value = session.name;
    input.className = "claude-terminal-tab-rename";

    const commit = () => {
      this.host.onRename(sessionId, input.value);
    };

    input.addEventListener("blur", commit);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.blur();
      } else if (e.key === "Escape") {
        input.value = session.name;
        input.blur();
      }
    });

    nameSpan.replaceWith(input);
    input.focus();
    input.select();
  }

  private addLayoutItems(menu: Menu) {
    const cur = this.host.getSettings().tabBarButtons ?? "compact";
    for (const l of TAB_BAR_LAYOUTS) {
      menu.addItem((i) => i.setTitle(l.label).setChecked(cur === l.id).onClick(async () => {
        this.host.getSettings().tabBarButtons = l.id;
        await this.host.saveSettings();
        this.host.refreshAllTabBars?.();
        this.render();
      }));
    }
  }

  private showHistoryMenu(anchor: HTMLElement) {
    // Close any existing history dropdown
    this.closeHistoryMenu();

    const settings = this.host.getSettings();
    const history = settings.sessionHistory;
    const seen = new Set<string>();
    const entries: SessionHistoryEntry[] = [];
    for (let i = history.length - 1; i >= 0; i--) {
      const entry = history[i];
      if (seen.has(entry.name)) continue;
      seen.add(entry.name);
      entries.push(entry);
      if (seen.size >= 15) break;
    }

    // Recently closed tabs (named or not), newest first, skipping ones already open.
    const openIds = new Set(Array.from(this.host.getSessions().values()).map(s => s.claudeSessionId).filter(Boolean));
    const closed: ClosedSessionEntry[] = (settings.recentlyClosed ?? [])
      .filter(e => !(e.sessionId && openIds.has(e.sessionId)))
      .slice()
      .reverse();

    if (entries.length === 0 && closed.length === 0) {
      new Notice("No session history yet");
      return;
    }

    const dropdown = document.createElement("div");
    dropdown.className = "claude-terminal-history-dropdown";
    const rect = anchor.getBoundingClientRect();
    dropdown.style.position = "fixed";
    dropdown.style.right = `${window.innerWidth - rect.right}px`;
    dropdown.style.top = `${rect.bottom + 4}px`;
    dropdown.style.zIndex = "10000";

    const sectionLabel = (text: string) =>
      dropdown.createDiv({ cls: "claude-terminal-history-section", text });

    if (closed.length > 0) {
      sectionLabel("Recently closed");
      const now = Date.now();
      for (const entry of closed) {
        const row = dropdown.createDiv({ cls: `claude-terminal-history-item is-closed${entry.remote ? " is-remote" : ""}` });
        if (entry.remote) {
          const remoteIcon = row.createSpan({ cls: "claude-terminal-history-remote-icon" });
          setIcon(remoteIcon, "server");
          remoteIcon.title = `Remote session on ${entry.remote.host}`;
        }
        const nameEl = row.createSpan({ cls: "claude-terminal-history-name", text: entry.name });
        row.createSpan({ cls: "claude-terminal-history-meta", text: formatClosedAgo(entry.closedAt, now) });
        row.title = "Reopen this tab";
        const reopen = () => {
          this.closeHistoryMenu();
          const s = this.host.getSettings();
          s.recentlyClosed = removeClosedSession(s.recentlyClosed ?? [], entry);
          void this.host.saveSettings();
          // Auto-named tabs come back under a fresh "Session N" so they stay unnamed.
          this.host.onNewSession(entry.userNamed ? entry.name : undefined, true, entry.sessionId, entry.remote, entry.agent);
        };
        nameEl.addEventListener("click", reopen);
        row.addEventListener("click", (e) => { if (e.target === row) reopen(); });
      }
      if (entries.length > 0) sectionLabel("Named sessions");
    }

    for (const entry of entries) {
      const row = dropdown.createDiv({ cls: `claude-terminal-history-item${entry.remote ? " is-remote" : ""}` });

      if (entry.remote) {
        const remoteIcon = row.createSpan({
          cls: "claude-terminal-history-remote-icon",
          attr: { "aria-label": `Remote: ${entry.remote.host}` },
        });
        setIcon(remoteIcon, "server");
        remoteIcon.title = `Remote session on ${entry.remote.host}`;
      }

      const nameEl = row.createSpan({ cls: "claude-terminal-history-name", text: entry.name });
      nameEl.addEventListener("click", () => {
        this.closeHistoryMenu();
        this.host.onNewSession(entry.name, true, entry.sessionId, entry.remote, entry.agent);
      });

      const delBtn = row.createSpan({ cls: "claude-terminal-history-delete" });
      setIcon(delBtn, "x");
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const s = this.host.getSettings();
        s.sessionHistory = s.sessionHistory
          .filter((h) => h.name !== entry.name);
        void this.host.saveSettings();
        row.remove();
        // Close if no rows are left
        if (!dropdown.querySelector(".claude-terminal-history-item")) this.closeHistoryMenu();
      });
    }

    document.body.appendChild(dropdown);
    this.activeHistoryDropdown = dropdown;

    // Close on click outside
    const closeHandler = (e: MouseEvent) => {
      if (!dropdown.contains(e.target as Node) && e.target !== anchor) {
        this.closeHistoryMenu();
        document.removeEventListener("mousedown", closeHandler, true);
      }
    };
    document.addEventListener("mousedown", closeHandler, true);
    this.historyCloseHandler = closeHandler;
  }

  closeHistoryMenu() {
    if (this.activeHistoryDropdown) {
      this.activeHistoryDropdown.remove();
      this.activeHistoryDropdown = null;
    }
    if (this.historyCloseHandler) {
      document.removeEventListener("mousedown", this.historyCloseHandler, true);
      this.historyCloseHandler = null;
    }
  }
}
