import { expect, test } from "@playwright/test";

test("frontend loads and local backend is healthy", async ({ page, request }) => {
  await page.goto("/");
  await page.getByRole("button", { name: /Start a room/ }).click();
  await expect(
    page.getByRole("heading", { name: "Who’s in the room?" }),
  ).toBeVisible();
  expect(await (await request.get("/health")).json()).toEqual({ status: "ok" });
});
