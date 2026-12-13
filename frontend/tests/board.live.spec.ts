import { expect, test, type Browser } from "@playwright/test";
import { changeSpeech, HEARD, joinVoice, openPlan, participant, quiet, speak, inviteLink } from "./voice-helpers";

test("spoken preferences and budget sync with provenance, correction and conflict", async () => {
  test.skip(
    !process.env.BOARD_SMOKE,
    "Requires real worker and BOARD_TEST_WAV_DIR",
  );
  test.setTimeout(600000); // each spoken step can wait one loop of its clip
  const browsers: Browser[] = [];
  try {
    let alice = await participant(browsers, "alice", "Board Alice");
    let bob = await participant(
      browsers,
      "bob",
      "Board Bob",
      await inviteLink(alice),
    );
    // Alice turned Pip on when she created the room; "Hey Pip, …" writes as the asker.
    await speak(alice);
    const tokyo = bob.getByRole("article", { name: /^(Tokyo|Tokyo, Japan)$/i });
    await expect(tokyo).toContainText("Board Alice · revision 1 · from voice", {
      timeout: HEARD,
    });
    await quiet(alice);
    await expect(tokyo).toContainText("1st choice"); // personal, ranked first
    await speak(bob);
    await expect(
      alice.getByRole("article", { name: /^(Goa|Goa, India)$/i }),
    ).toContainText("Board Bob · revision 1 · from voice", { timeout: HEARD });
    bob = await changeSpeech(bob, "budget", browsers);
    await speak(bob);
    const pending = alice.getByRole("article", {
      name: "₹60,000 per person",
      exact: true,
    });
    await expect(pending).toContainText("pending", { timeout: HEARD });
    await quiet(bob);
    await expect(pending).toContainText("Board Bob · revision 1 · from voice");
    await expect(
      bob.getByRole("button", { name: "Confirm as group budget" }),
    ).toHaveCount(0);
    await pending
      .getByRole("button", { name: "Confirm as group budget" })
      .click();
    await expect(pending).toContainText("confirmed");
    await pending.getByText("Correct budget", { exact: true }).click();
    await pending.getByLabel("Corrected budget per person (INR)").fill("55000");
    await pending
      .getByRole("button", { name: "Save confirmed budget" })
      .click();
    const corrected = bob.getByRole("article", {
      name: "₹55,000 per person",
      exact: true,
    });
    await expect(corrected).toContainText("revision 3", { timeout: 15000 });
    await openPlan(bob);
    await bob.getByLabel("Proposal name").fill("Weekend draft");
    await bob.getByLabel("Estimated cost per person (INR)").fill("70000");
    await bob.getByRole("button", { name: "Add draft proposal" }).click();
    await openPlan(alice);
    await expect(
      alice.getByText("Over the confirmed budget by ₹15,000 per person."),
    ).toBeVisible({ timeout: 15000 });
    alice = await changeSpeech(alice, "ambiguous", browsers);
    await speak(alice);
    // Pip answers (asks for a number) instead of writing an unclear budget.
    await expect(alice.locator('.pet[data-mood="speaking"]')).toBeVisible({
      timeout: HEARD,
    });
    await expect(alice.locator('.pet[data-mood="speaking"]')).toHaveCount(0, {
      timeout: 30000,
    });
    await quiet(alice);
    await expect(alice.locator('[data-board-entry="constraint"]')).toHaveCount(
      1,
    );
    await bob.reload();
    await joinVoice(bob); // the board shows only while in voice
    await expect(corrected).toContainText("confirmed", { timeout: 20000 });
    await openPlan(bob);
    await expect(
      bob.getByText("Over the confirmed budget by ₹15,000 per person."),
    ).toBeVisible();
    // The host turning Pip off makes it leave the call.
    await alice.getByLabel("Pip on for this room").click();
    await expect(alice.locator('[data-voice-participant="samepage-ai"]')).toHaveCount(0, {
      timeout: 20000,
    });
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
  }
});
