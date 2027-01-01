// Tab bar check in headless Obsidian against the fake remote box (setup: see scripts/remote-scenario.mjs):
// Codex beside Claude in a split, forking Codex and remote Claude tabs, and the three button layouts.
export default async function ({ page, shot, sleep, pluginId }) {
  const log = (...a) => console.log("•", ...a);
  await page.evaluate((id) => {
    const p = window.app.plugins.plugins[id];
    Object.assign(p.settings, { remoteHost: "testbox", remoteVaultPath: "~/Vault", remoteUseMosh: false, newTabsRemote: false, tabBarButtons: "compact" });
    require("fs").copyFileSync("/usr/local/bin/claude", process.env.PATH.split(":")[0] + "/claude");
    return p.saveSettings();
  }, pluginId);
  // Modals and menus open in the active window; the harness leaves Settings open.
  for (const pg of page.context().pages()) if (pg !== page) await pg.close().catch(() => {});
  await page.bringToFront();
  await page.evaluate(() => window.app.commands.executeCommandById("claude-code-terminal:open-claude-terminal-center"));
  await sleep(3000);

  const tabs = () => page.evaluate(() => {
    const m = window.app.workspace.getLeavesOfType("claude-terminal-view")[0].view.manager;
    return Array.from(m.sessions.values()).map((s) => {
      const b = s.terminal.buffer.active; let text = "";
      for (let i = 0; i < b.length; i++) text += b.getLine(i)?.translateToString(true) + "\n";
      return { id: s.id, name: s.name, agent: s.agent, remote: s.remote?.host ?? null, conv: s.claudeSessionId, text: text.replace(/\n/g, " ") };
    });
  });
  const waitTab = async (what, fn) => {
    for (let i = 0; i < 80; i++) { const t = (await tabs()).find(fn); if (t) return t; await sleep(500); }
    throw new Error("timed out: " + what + "\n" + JSON.stringify(await tabs(), null, 1).slice(0, 3000));
  };
  const type = async (id, text) => {
    await page.evaluate((id) => window.app.workspace.getLeavesOfType("claude-terminal-view")[0].view.manager.switchToSession(id), id);
    await sleep(400);
    await page.locator(".claude-terminal-session:visible .xterm-helper-textarea").first().focus();
    await page.keyboard.type(text); await page.keyboard.press("Enter");
  };
  const more = async (item) => {
    await page.locator('.claude-terminal-tab-action[aria-label="More actions"]').click();
    await page.locator(".menu-item", { hasText: item }).first().click();
  };

  // A local Claude tab and a local Codex tab (Shift-click + opens Codex).
  const claude = await waitTab("claude", (t) => t.agent === "claude" && /FAKE CLAUDE/.test(t.text));
  await type(claude.id, "hello claude");
  await page.locator('.claude-terminal-tab-action[aria-label="New session"]').click({ modifiers: ["Shift"] });
  const codex = await waitTab("codex", (t) => t.agent === "codex" && /FAKE CODEX/.test(t.text));
  await type(codex.id, "hello codex");
  const codexConv = (await waitTab("codex id", (t) => t.id === codex.id && t.conv)).conv;
  await shot("t1-compact");

  // Split: Codex beside Claude.
  await more("Side by side");
  await sleep(1200);
  const shown = await page.locator(".claude-terminal-session:visible").count();
  if (shown !== 2) throw new Error("split shows " + shown + " panes");
  const paneText = await page.locator(".claude-terminal-session:visible").allInnerTexts();
  if (!paneText.some((t) => /FAKE CODEX/.test(t)) || !paneText.some((t) => /FAKE CLAUDE/.test(t))) throw new Error("split isn't Codex + Claude");
  await shot("t2-split-codex-claude");
  log("split: Codex on one side, Claude on the other");
  await more("Close side by side");

  // Fork the Codex tab (from the ⋯ menu, active tab = Codex).
  await page.evaluate((id) => window.app.workspace.getLeavesOfType("claude-terminal-view")[0].view.manager.switchToSession(id), codex.id);
  await sleep(300);
  await more("Fork this session");
  const fork = await waitTab("codex fork", (t) => t.name.endsWith("(fork)") && t.agent === "codex" && /resumed=fork/.test(t.text));
  const forkConv = (await waitTab("fork id", (t) => t.id === fork.id && t.conv && t.conv !== codexConv)).conv;
  if (!fork.text.includes(codexConv) && !/resumed=fork/.test(fork.text)) throw new Error("fork didn't start from the original");
  const orig = (await tabs()).find((t) => t.id === codex.id);
  if (orig.conv !== codexConv) throw new Error("original Codex tab's id changed");
  log("forked Codex: new id", forkConv, "original kept", codexConv);

  // Fork a remote Claude tab from its right-click menu: the fork runs on the box too.
  await page.locator('.claude-terminal-tab-action[aria-label="New session"]').click({ button: "right" });
  await page.locator(".menu-item", { hasText: "New session on testbox" }).click();
  const rc = await waitTab("remote claude", (t) => t.remote === "testbox" && t.agent === "claude" && /FAKE CLAUDE user=remote/.test(t.text));
  await page.evaluate(([id]) => window.app.workspace.getLeavesOfType("claude-terminal-view")[0].view.manager.renameSession(id, "Box chat"), [rc.id]);
  await type(rc.id, "hi box");
  const rcConv = (await waitTab("remote claude id", (t) => t.id === rc.id && t.conv)).conv;
  await page.locator(".claude-terminal-tab", { hasText: "Box chat" }).click({ button: "right" });
  await shot("t3-tab-menu-fork");
  await page.locator(".menu-item", { hasText: "Fork into a new tab" }).click();
  const rfork = await waitTab("remote fork", (t) => t.name === "Box chat (fork)" && t.remote === "testbox" && /user=remote .*resumed=fork lines=2/.test(t.text));
  await waitTab("remote fork id", (t) => t.id === rfork.id && t.conv && t.conv !== rcConv);
  log("forked remote Claude on testbox, original kept");

  // The three layouts.
  await page.locator('.claude-terminal-tab-action[aria-label="More actions"]').click();
  await shot("t4-more-menu");
  await page.locator(".menu-item", { hasText: "all, always shown" }).click();
  await sleep(500);
  if (!(await page.locator('.claude-terminal-tab-action[aria-label="Send feedback"]').count())) throw new Error("all layout missing feedback");
  await shot("t5-all");
  await page.locator('.claude-terminal-tab-action[aria-label="Send feedback"]').click({ button: "right" });
  await page.locator(".menu-item", { hasText: "shown on hover" }).click();
  await sleep(500);
  await page.mouse.move(700, 600);
  await sleep(400);
  await shot("t6-hover-idle");
  await page.locator(".claude-terminal-tab-bar").first().hover();
  await sleep(400);
  await shot("t7-hover-over");
  const saved = await page.evaluate((id) => window.app.plugins.plugins[id].settings.tabBarButtons, pluginId);
  if (saved !== "hover") throw new Error("layout not saved: " + saved);
  log("layouts switch from the tab bar and are saved");
}
