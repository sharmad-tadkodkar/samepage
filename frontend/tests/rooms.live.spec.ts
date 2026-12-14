import { test, expect } from "@playwright/test";
import { openPeople } from "./voice-helpers";
test("real Firebase rooms: invite, two users, refresh, consent, leave and rejoin", async ({
  browser,
}) => {
  test.skip(!process.env.ROOMS_SMOKE, "Opt-in live Firebase/Firestore test");
  const a = await browser.newContext(),
    b = await browser.newContext();
  const alice = await a.newPage(),
    bob = await b.newPage();
  try {
    await alice.goto("/");
    await alice.getByRole("button", { name: /Start a room/ }).click();
    await alice.getByLabel("Your display name").fill("Alice");
    await expect(
      alice.getByRole("button", { name: "Create room" }),
    ).toBeEnabled({ timeout: 20000 });
    await alice.getByRole("button", { name: "Create room" }).click();
    await expect(
      alice.getByRole("heading", { name: "Travel room" }),
    ).toBeVisible({ timeout: 20000 });
    const link = await alice.getByLabel("Invitation link").inputValue();
    await bob.goto(link);
    await bob.getByLabel("Your display name").fill("Bob");
    await expect(bob.getByRole("button", { name: "Join room" })).toBeEnabled({
      timeout: 20000,
    });
    await bob.getByRole("button", { name: "Join room" }).click();
    for (const page of [alice, bob]) {
      await openPeople(page);
      await expect(page.getByText(/Alice · owner/)).toBeVisible();
      await expect(page.getByText(/Bob · member/)).toBeVisible({
        timeout: 20000,
      });
      await expect(page.getByText("Room synced", { exact: true })).toBeVisible({
        timeout: 20000,
      });
    }
    await bob.getByLabel("Let Pip hear me").click();
    await expect(
      bob.getByLabel("Let Pip hear me"),
    ).toBeChecked();
    await bob.reload();
    await openPeople(bob);
    await expect(bob.getByText(/Bob · member.*\(you\)/)).toBeVisible({
      timeout: 20000,
    });
    await expect(
      bob.getByLabel("Let Pip hear me"),
    ).toBeChecked();
    await expect(bob.locator(".people li")).toHaveCount(2);
    await bob.getByRole("button", { name: "Leave room" }).click();
    await expect(alice.getByText(/Bob · member · left/)).toBeVisible({
      timeout: 20000,
    });
    await bob.getByRole("button", { name: "Join room" }).click();
    await expect(bob.getByText("Room synced", { exact: true })).toBeVisible({
      timeout: 20000,
    });
    await openPeople(bob);
    await expect(bob.locator(".people li")).toHaveCount(2);
    await expect(
      bob.getByLabel("Let Pip hear me"),
    ).not.toBeChecked();
  } finally {
    await a.close();
    await b.close();
  }
});
