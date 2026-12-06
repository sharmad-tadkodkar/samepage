import { expect, test } from "@playwright/test";

test("frontend loads and real local backend is healthy", async ({ page }) => {
  await page.goto("/diagnostics");
  await expect(page.getByRole("heading", { name: "Connection check" })).toBeVisible();
  await expect(page.getByText("Backend healthy", { exact: true })).toBeVisible();
  await expect(page.getByText("Not connected", { exact: true })).toBeVisible();
});

test("unavailable backend has a visible error", async ({ page }) => {
  await page.route("**/health", route => route.abort());
  await page.goto("/diagnostics");
  await expect(page.getByText("Backend unavailable. Start the local API.")).toBeVisible();
});

test("missing credentials have a visible error (mocked configuration response)", async ({ page }) => {
  await page.route("**/api/rooms/*/voice", route => route.fulfill({
    status: 503, contentType: "application/json",
    body: JSON.stringify({ detail: "Set LIVEKIT_API_KEY in the backend environment." }),
  }));
  await page.goto("/diagnostics");
  await page.getByRole("button", { name: "Test LiveKit connection" }).click();
  await expect(page.getByText("Set LIVEKIT_API_KEY in the backend environment.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Test LiveKit connection" })).toBeEnabled();
});
