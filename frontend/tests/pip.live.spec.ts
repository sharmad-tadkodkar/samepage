import { expect, test, type Browser } from "@playwright/test";
import { HEARD, inviteLink, openNotes, openRoom, participant, quiet, speak } from "./voice-helpers";

test("always-on Pip: opted-in transcript, wake question, speaker-only suggestion, delete mine", async () => {
  test.skip(
    !process.env.PIP_SMOKE,
    "Requires the real worker, Speech-to-Text/Text-to-Speech and BOARD_TEST_WAV_DIR",
  );
  test.setTimeout(600000);
  const browsers: Browser[] = [];
  try {
    // question: "Hey Pip, which month is best for a beach trip to Goa?"
    const alice = await participant(browsers, "question", "Pip Alice");
    const invite = await inviteLink(alice);
    // goa: ordinary talk, no wake word
    const bob = await participant(browsers, "goa", "Pip Bob", invite);
    // carol: never opts in, so Pip must never transcribe her
    const carol = await participant(browsers, "carol", "Pip Carol", invite, false);

    await expect(alice.getByRole("button", { name: "Pip on · hears 2 of 3" })).toBeVisible({
      timeout: 60000,
    });
    await speak(alice);
    await speak(bob);

    // Only Bob is offered his own words; Alice and Carol see nothing.
    const offer = bob
      .getByRole("list", { name: "Pip heard you" })
      .getByRole("listitem")
      .filter({ hasText: /Add Goa.* as your preference\?/ });
    await expect(offer).toBeVisible({ timeout: HEARD });
    await quiet(bob);
    await expect(alice.locator(".heard-chip")).toHaveCount(0);
    await expect(carol.locator(".heard-chip")).toHaveCount(0);
    await offer.getByRole("button", { name: "Add", exact: true }).click();
    await expect(alice.getByRole("article", { name: /^Goa/i })).toContainText("Pip Bob", {
      timeout: 20000,
    });

    // Alice's wake question gets a spoken answer and a written card.
    await openNotes(alice);
    const card = alice.getByRole("listitem", { name: "Pip answer" }).first();
    await expect(card).toContainText("Pip Alice asked:", { timeout: HEARD });
    await quiet(alice);
    const transcript = alice.getByRole("region", { name: "Transcript" });
    await expect(transcript).toContainText("Pip Bob");
    await expect(transcript).not.toContainText("Pip Carol");

    // Bob deletes his lines; they disappear for everyone.
    await bob.getByRole("button", { name: "Leave voice", exact: true }).click();
    await openNotes(bob);
    const data = bob.getByRole("region", { name: "Your data" });
    if (!(await data.getByRole("button", { name: "Delete my lines" }).isVisible())) {
      await data.getByText("Your data").click(); // folded by default
    }
    await bob.getByRole("button", { name: "Delete my lines" }).click();
    await bob.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(transcript).not.toContainText("Pip Bob", { timeout: 20000 });
    await expect(transcript).toContainText("Pip Alice");

    // The host turns Pip off; it leaves the call.
    await openRoom(alice);
    await alice.getByLabel("Pip on for this room").click();
    await expect(alice.getByRole("button", { name: /^Pip on/ })).toHaveCount(0);
    await expect(alice.locator('[data-voice-participant="samepage-ai"]')).toHaveCount(0, {
      timeout: 20000,
    });
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
  }
});

test("conversational Pip answers when talked to by name, without \"Hey Pip\"", async () => {
  test.skip(
    !process.env.PIP_SMOKE,
    "Requires the real worker, Speech-to-Text/Text-to-Speech and BOARD_TEST_WAV_DIR",
  );
  test.setTimeout(300000);
  const browsers: Browser[] = [];
  try {
    // nowake: "So what do you think, Pip, is January too hot for a beach trip to Goa?"
    const alice = await participant(browsers, "nowake", "Pip Alice");
    await expect(alice.getByRole("button", { name: "Pip on · hears 1 of 1" })).toBeVisible({
      timeout: 60000,
    });
    await speak(alice);
    await openNotes(alice);
    const card = alice.getByRole("listitem", { name: "Pip answer" }).first();
    await expect(card).toContainText("Pip Alice asked:", { timeout: HEARD });
    await expect(card).toContainText(/january/i);
    await quiet(alice);
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
  }
});
