import { expect, test } from "@playwright/test";

test("real browser connects, disconnects and reconnects to LiveKit", async ({ page }) => {
  test.skip(!process.env.LIVEKIT_SMOKE, "Opt in with LIVEKIT_SMOKE=1 and start a credentialed backend.");
  await page.goto("/diagnostics");
  await page.getByRole("button", { name: "Test LiveKit connection" }).click();
  await expect(page.getByText("LiveKit connected — microphone off")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
  await expect(page.getByText("Disconnected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Test LiveKit connection" }).click();
  await expect(page.getByText("LiveKit connected — microphone off")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Disconnect", exact: true }).click();
});
