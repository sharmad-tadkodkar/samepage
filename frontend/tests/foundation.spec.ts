import { expect, test } from "@playwright/test";

test("frontend loads and local backend is healthy", async ({ page, request }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Start a room/ }).click();
  await expect(
    page.getByRole("heading", { name: "Who’s in the room?" }),
  ).toBeVisible();
  expect(await (await request.get("/health")).json()).toEqual({ status: "ok" });
});

test("a pasted room link opens that room's lobby, and a bad one is refused", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Start a room/ }).click();
  await page.getByRole("button", { name: /Paste it/ }).click();
  await page.getByLabel("Room link").fill("not a link");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByText("isn’t a SamePage room link")).toBeVisible();
  const origin = new URL(page.url()).origin;
  await page.getByLabel("Room link").fill("https://elsewhere.example/?room=abc#invite=xyz");
  await page.getByRole("button", { name: "Open" }).click();
  await expect(page.getByRole("button", { name: "Join room" })).toBeVisible();
  expect(page.url()).toBe(`${origin}/?room=abc#invite=xyz`);
});
