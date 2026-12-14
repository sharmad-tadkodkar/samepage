import { expect, test, type Browser } from "@playwright/test";
import { joinVoice, openPlan, voiceBrowser } from "./voice-helpers";

test("owner can propose every researched option", async () => {
  test.skip(!process.env.PLAN_SMOKE, "Runs one web research job");
  test.setTimeout(400000);
  const browsers: Browser[] = [];
  try {
    const ctx = await voiceBrowser("goa", browsers);
    const page = await ctx.newPage();
    await page.setViewportSize({ width: 1512, height: 860 });
    await page.goto("/");
    await page.getByRole("button", { name: /Start a room/ }).click();
    await page.getByLabel("Your display name").fill("Options Owner");
    await page.getByRole("button", { name: "Create room", exact: true }).click();
    await expect(page.getByText("Room synced", { exact: true })).toBeVisible({ timeout: 20000 });
    await joinVoice(page);
    await page.getByLabel("Your budget (INR)").fill("60000");
    await page.getByRole("button", { name: "Suggest budget" }).click();
    await page.getByRole("button", { name: "Confirm as group budget" }).click();
    await openPlan(page);
    await page.getByRole("button", { name: "Research options" }).click();
    const proposal = page.getByRole("article", { name: /^Proposal revision/ });
    await expect(proposal).toHaveAttribute("data-proposal-status", "proposed", { timeout: 300000 });
    const buttons = proposal.getByRole("button", { name: /^Propose / });
    expect(await buttons.count()).toBeGreaterThan(0); // research returns up to 3 in budget
    for (let i = 0; i < (await buttons.count()); i++) {
      const b = buttons.nth(i);
      // Homepage CSS once clipped these buttons inside the option cards.
      const clickable = await b.evaluate((el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === el; });
      expect(clickable, await b.innerText()).toBe(true);
    }
    const before = await proposal.getAttribute("aria-label");
    await buttons.first().click({ timeout: 10000 });
    await expect(page.getByRole("article", { name: /^Proposal revision/ })).not.toHaveAttribute("aria-label", before!, { timeout: 15000 });
  } finally {
    for (const b of browsers) await b.close();
  }
});
