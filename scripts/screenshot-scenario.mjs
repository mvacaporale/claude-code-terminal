// Default scenario for scripts/screenshot.mjs: open the terminal, add a second
// tab, then show both side by side. Copy this file and pass it with
// --scenario to shoot a different change.
export default async function ({ page, shot, sleep }) {
  const command = (id) => page.evaluate((id) => window.app.commands.executeCommandById(id), id);
  // Menus and modals open in the active window, and the harness leaves Settings open: close it.
  for (const pg of page.context().pages()) if (pg !== page) await pg.close().catch(() => {});
  await page.bringToFront();

  await command("claude-code-terminal:open-claude-terminal-center");
  await page.locator(".claude-terminal-tab").first().waitFor();
  await sleep(1500);
  await shot("1-one-tab");

  await command("claude-code-terminal:new-terminal-session");
  await sleep(1500);
  await shot("2-two-tabs");

  // The Settings window can open late; menus would land there.
  for (const pg of page.context().pages()) if (pg !== page) await pg.close().catch(() => {});
  await page.bringToFront();
  // The tab bar re-renders as tabs settle; retry until the menu is up.
  for (let i = 0; i < 5 && !(await page.locator(".menu").count()); i++) {
    await page.locator('.claude-terminal-tab-action[aria-label="More actions"]').click();
    await sleep(500);
  }
  await shot("2b-more-menu");
  await page.locator(".menu-item", { hasText: "Side by side" }).click();
  await sleep(1500);
  await shot("3-side-by-side");

  // The right-click menu on a tab.
  await page.locator(".claude-terminal-tab").first().click({ button: "right" });
  await shot("4-tab-menu");
  await page.keyboard.press("Escape");
}
