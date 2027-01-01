// End-to-end check of remote tabs, Codex ids, moving tabs and restore, in a real
// (headless) Obsidian. Needs the fake box from scripts/remote-test-setup.sh (an ssh
// host "testbox" as a separate user, fake `claude` and `codex` on PATH). Run:
//
//   sudo bash scripts/remote-test-setup.sh
//   mkdir -p /tmp/lh && ln -sfn ~/.cache /tmp/lh/.cache
//   HOME=/tmp/lh npm run screenshot -- --scenario scripts/remote-scenario.mjs --out /tmp/shots
//
// HOME is separate so the fake agents' files don't land in your real ~/.claude.
// Throws (non-zero exit) on the first check that fails.
import { createRequire } from "node:module";
const require_ = createRequire(import.meta.url);

export default async function ({ page, shot, sleep, pluginId }) {
  const command = (id) => page.evaluate((id) => window.app.commands.executeCommandById(id), id);
  const log = (...a) => console.log("•", ...a);

  // Settings: remote host = the fake box, mosh on, restore on. The local fake claude
  // replaces the harness's stub (first entry on PATH).
  await page.evaluate((id) => {
    const p = window.app.plugins.plugins[id];
    Object.assign(p.settings, {
      remoteHost: "testbox", remoteVaultPath: "~/Vault", remoteUseMosh: true,
      restoreSessionsOnStartup: true, newTabsRemote: true,
    });
    const fs = require("fs");
    const stubDir = process.env.PATH.split(":")[0];
    fs.copyFileSync("/usr/local/bin/claude", stubDir + "/claude");
    return p.saveSettings();
  }, pluginId);

  const tabs = () => page.evaluate(async () => {
    const leaf = window.app.workspace.getLeavesOfType("claude-terminal-view")[0];
    await leaf?.loadIfDeferred?.();
    const view = leaf?.view;
    const m = view?.manager;
    if (!m) return [];
    return Array.from(m.sessions.values()).map((s) => {
      const buf = s.terminal.buffer.active;
      let text = "";
      for (let i = 0; i < buf.length; i++) text += buf.getLine(i)?.translateToString(true) + "\n";
      return { id: s.id, name: s.name, agent: s.agent, remote: s.remote?.host ?? null, conv: s.claudeSessionId, text };
    });
  });
  const waitFor = async (what, fn, ms = 30000) => {
    const end = Date.now() + ms;
    let last;
    while (Date.now() < end) {
      last = await tabs();
      const hit = fn(last);
      if (hit) return hit;
      await sleep(500);
    }
    throw new Error(`Timed out waiting for: ${what}\n${JSON.stringify(last, null, 1).slice(0, 4000)}`);
  };
  const manager = (fnSrc, ...args) => page.evaluate(([src, args]) => {
    const m = window.app.workspace.getLeavesOfType("claude-terminal-view")[0].view.manager;
    return new Function("m", "args", src)(m, args);
  }, [fnSrc, args]);
  const type = async (tabId, text) => {
    await manager("m.switchToSession(args[0])", tabId);
    await sleep(400);
    await page.locator(".claude-terminal-session:visible .xterm-helper-textarea").focus();
    await page.keyboard.type(text);
    await page.keyboard.press("Enter");
  };

  // 1. Plain + (and a fresh window) opens Claude on the remote host, in 24-bit color with the light theme.
  await command("claude-code-terminal:open-claude-terminal-center");
  const first = await waitFor("first tab = remote claude", (t) => t.find((s) => s.remote && /FAKE CLAUDE user=remote/.test(s.text)), 45000);
  if (!/truecolor=1 fgbg=0;15/.test(first.text)) throw new Error("remote tab lacks truecolor/theme env:\n" + first.text);
  if (/obs-[a-z0-9]+-[a-z0-9]+:/.test(first.text)) throw new Error("tmux status bar still showing");
  log("plain + → remote Claude, 24-bit color, light theme hint, no tmux bar");
  await manager("m.renameSession(args[0], 'Remote claude')", first.id);
  await type(first.id, "hello remote");
  await waitFor("remote claude echo", (t) => t.find((s) => s.id === first.id && /echo: hello remote/.test(s.text)));
  await waitFor("remote claude id", (t) => t.find((s) => s.id === first.id && s.conv));
  await shot("r1-remote-claude");

  // 2. Shift-click + opens Codex on the remote host; its id is found once a message is sent.
  await page.locator('.claude-terminal-tab-action[aria-label="New session"]').click({ modifiers: ["Shift"] });
  const codex = await waitFor("remote codex", (t) => t.find((s) => s.agent === "codex" && s.remote && /FAKE CODEX user=remote/.test(s.text)));
  if (codex.name !== "Codex 2") throw new Error("codex tab name: " + codex.name);
  await manager("m.renameSession(args[0], 'Remote codex')", codex.id);
  await type(codex.id, "first codex message");
  const codexWithId = await waitFor("remote codex id", (t) => t.find((s) => s.id === codex.id && s.conv), 40000);
  log("shift+click + → remote Codex, id", codexWithId.conv);
  if (await page.locator(".claude-terminal-tab-agent").count()) throw new Error("Codex badge still on the tab");

  // 3. A local Codex tab (right-click menu), id found via its open rollout.
  await page.locator('.claude-terminal-tab-action[aria-label="New session"]').click({ button: "right" });
  await page.locator(".menu-item", { hasText: "New local Codex session" }).click();
  const lcodex = await waitFor("local codex", (t) => t.find((s) => s.agent === "codex" && !s.remote && /FAKE CODEX/.test(s.text)));
  await manager("m.renameSession(args[0], 'Local codex')", lcodex.id);
  await type(lcodex.id, "local codex message");
  const lcodexId = (await waitFor("local codex id", (t) => t.find((s) => s.id === lcodex.id && s.conv), 40000)).conv;
  log("local Codex id", lcodexId);
  await shot("r2-three-tabs");

  // 4. Tab menu shows Move; move the remote Claude tab here (transcript carried over).
  await page.locator(".claude-terminal-tab", { hasText: "Remote claude" }).click({ button: "right" });
  await shot("r3-tab-menu");
  await page.locator(".menu-item", { hasText: "Move to this computer" }).click();
  const moved = await waitFor("claude moved local", (t) =>
    t.find((s) => s.name === "Remote claude" && !s.remote && /resumed=yes lines=2/.test(s.text)), 45000);
  const order = (await tabs()).map((s) => s.name);
  if (order[0] !== "Remote claude") throw new Error("moved tab lost its place: " + order.join(", "));
  log("moved Claude remote → local, conversation kept, same position");

  // 5. Move the local Codex tab to the remote host.
  await page.locator(".claude-terminal-tab", { hasText: "Local codex" }).click({ button: "right" });
  await page.locator(".menu-item", { hasText: "Move to testbox" }).click();
  await waitFor("codex moved remote", (t) =>
    t.find((s) => s.name === "Local codex" && s.remote && new RegExp(`user=remote file=rollout-.*${lcodexId}.jsonl resumed=yes`).test(s.text)), 45000);
  log("moved Codex local → remote, conversation kept");

  // 6. Move the local Claude back to the remote host: still the same conversation.
  await page.locator(".claude-terminal-tab", { hasText: "Remote claude" }).click({ button: "right" });
  await page.locator(".menu-item", { hasText: "Move to testbox" }).click();
  await waitFor("claude moved back remote", (t) =>
    t.find((s) => s.name === "Remote claude" && s.remote && /user=remote id=.* resumed=yes lines=2/.test(s.text)), 45000);
  log("moved Claude local → remote again");
  await shot("r4-after-moves");

  // 7. Reload the plugin: every named tab comes back, each resuming its own conversation.
  const before = (await tabs()).map(({ name, agent, remote, conv }) => ({ name, agent, remote, conv }));
  await page.evaluate(async (id) => { await window.app.plugins.disablePlugin(id); await window.app.plugins.enablePlugin(id); }, pluginId);
  await sleep(1500);
  const leafInfo = await page.evaluate(() => window.app.workspace.getLeavesOfType("claude-terminal-view").map((l) => l.view?.getViewType?.() + ":" + !!l.view?.manager));
  log("after reload, terminal leaves:", JSON.stringify(leafInfo));
  if (!leafInfo.length) await command("claude-code-terminal:open-claude-terminal-center");
  // Remote tabs reattach their still-running tmux session, so the screen is just redrawn.
  const flat = (t) => t.replace(/\n/g, "");
  const after = await waitFor("restored", (t) => t.length >= 3 && t.every((s) => flat(s.text).trim()) ? t : null, 60000);
  for (const b of before) {
    const a = after.find((s) => s.name === b.name);
    if (!a) throw new Error(`tab ${b.name} not restored`);
    if (a.agent !== b.agent || a.remote !== b.remote || a.conv !== b.conv) throw new Error(`tab ${b.name} changed: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`);
    if (b.agent === "codex" && b.conv && !flat(a.text).includes(b.conv)) throw new Error(`codex tab ${b.name} isn't on ${b.conv}:\n${a.text}`);
  }
  log("reload restored", after.map((s) => `${s.name} (${s.agent}${s.remote ? "@" + s.remote : ""})`).join(", "));
  await shot("r5-after-reload");

  // 8. Box "reboot": tmux gone. Reopening each remote tab starts its agent again on the same conversation.
  require_("child_process").execSync("su - remote -c 'tmux kill-server' || true");
  await page.evaluate(async (id) => { await window.app.plugins.disablePlugin(id); await window.app.plugins.enablePlugin(id); }, pluginId);
  await sleep(1500);
  const rebooted = await waitFor("resumed after reboot", (t) => t.length >= 3 &&
    t.every((s) => !s.remote || /resumed=yes/.test(flat(s.text))) ? t : null, 60000);
  for (const b of before.filter((x) => x.remote && x.agent === "codex")) {
    const a = rebooted.find((s) => s.name === b.name);
    if (!flat(a.text).includes(b.conv)) throw new Error(`after reboot ${b.name} didn't resume ${b.conv}:\n${a.text}`);
  }
  log("after a box reboot, remote tabs resume their own conversations");
  await shot("r6-after-reboot");
}
