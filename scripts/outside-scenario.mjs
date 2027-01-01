// End-to-end check of "Open a session started elsewhere" in a real (headless) Obsidian,
// against the fake remote box (see scripts/remote-scenario.mjs for setup and the command).
import { createRequire } from "node:module";
const require_ = createRequire(import.meta.url);
const { execSync } = require_("child_process");

export default async function ({ page, shot, sleep, pluginId }) {
  const log = (...a) => console.log("•", ...a);
  const vault = await page.evaluate((id) => {
    const p = window.app.plugins.plugins[id];
    Object.assign(p.settings, { remoteHost: "testbox", remoteVaultPath: "~/Vault", remoteUseMosh: false, newTabsRemote: true });
    require("fs").copyFileSync("/usr/local/bin/claude", process.env.PATH.split(":")[0] + "/claude");
    return p.saveSettings().then(() => window.app.vault.adapter.getBasePath());
  }, pluginId);

  // Sessions started in separate terminals: Codex on the box (with a thread name), Claude on this computer.
  execSync(`su - remote -c 'cd ~/Vault && printf "plan the garden\\n" | codex >/dev/null'`);
  const codexId = execSync(`su - remote -c 'ls ~/.codex/sessions/*/*/*/' | grep -o '[0-9a-f]\\{8\\}-[0-9a-f]\\{4\\}-[0-9a-f]\\{4\\}-[0-9a-f]\\{4\\}-[0-9a-f]\\{12\\}' | head -1`).toString().trim();
  execSync(`su - remote -c 'echo "{\\"id\\":\\"${codexId}\\",\\"thread_name\\":\\"Garden plan\\"}" >> ~/.codex/session_index.jsonl'`);
  execSync(`cd ${JSON.stringify(vault)} && printf "fix the export button\\n" | HOME=${process.env.HOME} /usr/local/bin/claude >/dev/null`);
  // A fork of it, the way Codex writes one: own file name, parent's history first, then its own session_meta.
  const forkId = "01a2d1ed-2bc4-70f2-ac59-35d269d83995";
  execSync(`su - remote -c 'f=$(ls ~/.codex/sessions/*/*/*/*${codexId}.jsonl); g=$(dirname $f)/rollout-2027-01-01T23-00-00-${forkId}.jsonl; cp $f $g; echo "{\\"type\\":\\"session_meta\\",\\"payload\\":{\\"id\\":\\"${forkId}\\",\\"cwd\\":\\"$HOME/Vault\\"}}" >> $g'`);
  log("outside sessions made; remote codex", codexId, "and its fork", forkId);

  await page.evaluate(() => window.app.commands.executeCommandById("claude-code-terminal:open-claude-terminal-center"));
  await sleep(3000);
  // The harness leaves Obsidian's Settings window open, and modals open in the active window: close it.
  for (const pg of page.context().pages()) if (pg !== page) await pg.close().catch(() => {});
  await page.bringToFront();
  await page.locator(".workspace").click({ position: { x: 5, y: 5 } }).catch(() => {});
  await sleep(500);

  const pick = async (text) => {
    await page.locator('.claude-terminal-tab-action[aria-label="New session"]').click({ button: "right" });
    await page.locator(".menu-item", { hasText: "Open a session started elsewhere" }).click();
    const item = page.locator(".suggestion-item", { hasText: text });
    try { await item.first().waitFor({ timeout: 20000 }); }
    catch (e) { await shot("o-fail"); throw e; }
    return item.first();
  };
  const tabs = () => page.evaluate(() => {
    const m = window.app.workspace.getLeavesOfType("claude-terminal-view")[0].view.manager;
    return Array.from(m.sessions.values()).map((s) => {
      const b = s.terminal.buffer.active; let text = "";
      for (let i = 0; i < b.length; i++) text += b.getLine(i)?.translateToString(true) + "\n";
      return { name: s.name, agent: s.agent, remote: s.remote?.host ?? null, conv: s.claudeSessionId, text };
    });
  });
  const waitTab = async (what, fn) => {
    for (let i = 0; i < 60; i++) { const t = (await tabs()).find(fn); if (t) return t; await sleep(500); }
    throw new Error("timed out: " + what + "\n" + JSON.stringify(await tabs(), null, 1).slice(0, 3000));
  };

  const garden = await pick("Garden plan");
  await page.locator(".suggestion-item", { hasText: "fix the export button" }).first().waitFor({ timeout: 20000 });
  await shot("o1-picker");
  await garden.click();
  await waitTab("codex resumed on box", (t) => t.name === "Garden plan" && t.agent === "codex" && t.remote === "testbox" &&
    t.text.replace(/\n/g, "").includes(`${codexId}.jsonl resumed=yes`));
  log("picked remote Codex: opened on testbox, resumed", codexId);

  const forkItem = await pick("(fork)");
  if (!(await forkItem.textContent()).includes(`fork of ${codexId.slice(0, 8)}`)) throw new Error("fork not labelled");
  await forkItem.click();
  await waitTab("fork resumed on box", (t) => t.agent === "codex" && t.remote === "testbox" &&
    t.text.replace(/\n/g, "").includes(`${forkId}.jsonl resumed=yes`));
  log("picked the fork: resumed the fork, not its parent");

  await (await pick("fix the export button")).click();
  await waitTab("claude resumed here", (t) => t.name === "fix the export button" && t.agent === "claude" && !t.remote && /resumed=yes lines=2/.test(t.text));
  log("picked local Claude: resumed on this computer");

  // Both are now in tabs, so the picker no longer offers them.
  await page.locator('.claude-terminal-tab-action[aria-label="New session"]').click({ button: "right" });
  await page.locator(".menu-item", { hasText: "Open a session started elsewhere" }).click();
  await sleep(5000);
  const left = await page.locator(".suggestion-item").allTextContents();
  if (left.some((t) => /Garden plan|plan the garden|fix the export/.test(t))) throw new Error("open sessions still offered: " + left.join(" | "));
  log("picker hides sessions already in a tab");
  await page.keyboard.press("Escape");
  await shot("o2-after");
}
