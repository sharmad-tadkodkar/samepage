import { expect, test } from "@playwright/test";

test("frontend loads and local backend is healthy", async ({ page, request }) => {
  await page.goto("/");
  await page.getByRole("button", { name: "Start deciding" }).click();
  await expect(
    page.getByRole("heading", { name: "Decide together, out loud" }),
  ).toBeVisible();
  expect(await (await request.get("/health")).json()).toEqual({ status: "ok" });
});
