import { ItemView, Menu, Notice, WorkspaceLeaf } from "obsidian";
import { TerminalSessionManager } from "./session-manager";
import { VIEW_TYPE_CLAUDE_TERMINAL, TerminalHighlight } from "./types";
import type { ThreadRef } from "./claude-threads";
import type ClaudeTerminalPlugin from "./main";

/** Docked terminal view (sidebar or main editor area). */
export class ClaudeTerminalView extends ItemView {
  private plugin: ClaudeTerminalPlugin;
  private manager: TerminalSessionManager | null = null;

  openOutsideSession() {
    this.manager?.openOutsideSession();
  }
  private initTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(leaf: WorkspaceLeaf, plugin: ClaudeTerminalPlugin) {
    super(leaf);
    this.plugin = plugin;
  }

  getViewType(): string {
    return VIEW_TYPE_CLAUDE_TERMINAL;
  }

  getDisplayText(): string {
    return "Claude terminal";
  }

  getIcon(): string {
    return "terminal";
  }

  async onOpen(): Promise<void> {
    await super.onOpen();
    const container = this.containerEl.children[1];
    container.empty();
    container.addClass("claude-terminal-view-container");
    if (this.plugin.settings.centeredView) {
      container.addClass("is-centered");
    }

    const tabBar = container.createDiv({ cls: "claude-terminal-tab-bar" });
    const sessionsContainer = container.createDiv({ cls: "claude-terminal-sessions-container" });

    this.initTimer = setTimeout(() => {
      this.initTimer = null;
      this.manager = new TerminalSessionManager(this.plugin, tabBar, sessionsContainer, true);
      // A review launch stashes a one-shot prompt: open straight into a single fresh
      // review session (skip restore/auto-create) rather than restoring old tabs.
      const seed = this.plugin.consumePromptSeed();
      if (seed) {
        this.manager.createSession(seed.name, false, false, undefined, undefined, seed.prompt);
        return;
      }
      const restored = this.plugin.settings.restoreSessionsOnStartup
        ? this.manager.restoreSessions()
        : false;
      if (!restored) {
        this.manager.createDefaultSession();
      }
    }, 100);
  }

  private isInSidebar(): boolean {
    const leaf = this.leaf;
    return leaf?.getRoot() !== this.app.workspace.rootSplit;
  }

  onPaneMenu(menu: Menu) {
    if (this.isInSidebar()) {
      menu.addItem((item) => {
        item.setTitle("Move to main editor").setIcon("arrow-right")
          .onClick(() => { void this.plugin.openInCenter(); });
      });
    } else {
      menu.addItem((item) => {
        item.setTitle("Move to sidebar").setIcon("arrow-left")
          .onClick(() => { void this.plugin.openInSidebar(); });
      });
    }
    menu.addItem((item) => {
      item.setTitle("Undock to floating window").setIcon("arrow-up-right")
        .onClick(() => this.plugin.undockToFloating());
    });
    menu.addItem((item) => {
      item.setTitle("New terminal session").setIcon("plus")
        .onClick(() => this.manager?.createDefaultSession());
    });
    menu.addItem((item) => {
      item.setTitle("Clear terminal").setIcon("eraser")
        .onClick(() => this.manager?.sendClear());
    });
    menu.addItem((item) => {
      item.setTitle("Save highlights").setIcon("save")
        .onClick(() => { void this.plugin.saveHighlights(); });
    });
    menu.addItem((item) => {
      item.setTitle("Clear all highlights").setIcon("trash")
        .onClick(() => {
          this.manager?.clearAllHighlights();
          new Notice("Highlights cleared");
        });
    });
  }

  async onClose(): Promise<void> {
    // If the leaf closes before the deferred init fires, cancel it so no
    // orphaned manager/PTY gets created.
    if (this.initTimer) {
      clearTimeout(this.initTimer);
      this.initTimer = null;
    }
    await super.onClose();
    this.manager?.persistSessions();
    this.manager?.destroyAll();
  }

  // Public API for plugin

  createSession(name?: string, initialInput?: string) {
    if (!name && !initialInput) this.manager?.createDefaultSession();
    else this.manager?.createSession(name, false, false, undefined, undefined, initialInput);
  }

  refreshTheme() {
    this.manager?.refreshTheme();
  }

  applyCenteredClass() {
    const container = this.containerEl.children[1] as HTMLElement | undefined;
    if (!container) return;
    container.classList.toggle("is-centered", this.plugin.settings.centeredView);
    requestAnimationFrame(() => this.manager?.refitActive());
  }

  getAllHighlights(): TerminalHighlight[] {
    return this.manager?.getAllHighlights() ?? [];
  }

  snapshotThreadRefs(): ThreadRef[] {
    return this.manager?.snapshotThreadRefs() ?? [];
  }

  reopenThread(ref: ThreadRef) {
    this.manager?.reopenThread(ref);
  }

  clearAllHighlights() {
    this.manager?.clearAllHighlights();
  }

  refreshTabBar() {
    this.manager?.renderTabBar();
  }
}
