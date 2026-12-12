import { expect, test, type Browser, type Page } from "@playwright/test";
import { DEPLOYED } from "./base-url";
import { changeSpeech, HEARD, openPlan, openRoom, participant, quiet, speak, inviteLink } from "./voice-helpers";

async function confirmBudget(owner: Page, speaker: Page, amount: string) {
  await openRoom(owner);
  const pending = owner.getByRole("article", {
    name: `₹${amount} per person`,
    exact: true,
  });
  await expect(pending).toContainText("pending", { timeout: HEARD });
  await quiet(speaker); // the clip loops; a repeat would bump the requirements version
  await expect(pending).toContainText("Plan Bob");
  await pending.getByRole("button", { name: "Confirm as group budget" }).click();
  await expect(pending).toContainText("confirmed");
}

test("Phase 5: spoken correction makes running research stale; revised proposal needs unanimous approval", async () => {
  test.skip(
    !process.env.PLAN_SMOKE || DEPLOYED,
    "Requires real worker, BOARD_TEST_WAV_DIR and a local backend with RESEARCH_DELAY_SECONDS=45",
  );
  test.setTimeout(600000); // two research jobs with grounded web research
  const browsers: Browser[] = [];
  try {
    const alice = await participant(browsers, "alice", "Plan Alice");
    let bob = await participant(
      browsers,
      "budget",
      "Plan Bob",
      await inviteLink(alice),
    );
    // Alice turned Pip on when she created the room; "Hey Pip, …" writes as the asker.
    await speak(bob);
    await confirmBudget(alice, bob, "60,000");
    // Ready Bob's correction clip before research starts, so the correction
    // lands while the job is still running.
    bob = await changeSpeech(bob, "correction", browsers);

    await openPlan(alice);
    const research = alice.getByRole("button", { name: "Research options" });
    await research.click();
    const jobs = alice.getByRole("list", { name: "Research jobs" });
    const first = jobs.getByRole("listitem").first();
    await expect(first).toContainText("₹60,000 per person (version 2)");
    await expect(first).toHaveAttribute("data-job-status", /queued|running/);

    await speak(bob);
    await confirmBudget(alice, bob, "50,000");
    await openPlan(alice);
    await expect(alice.getByText(/Requirements version 3\./)).toBeVisible();
    // Research delay plus grounded web research; the job deadline is 240 s.
    await expect(first).toHaveAttribute("data-job-status", "stale", {
      timeout: 240000,
    });
    await expect(alice.getByRole("article", { name: /^Proposal revision/ })).toHaveCount(0);

    await research.click();
    await openPlan(bob);
    const proposal = bob.getByRole("article", { name: /^Proposal revision/ });
    await expect(proposal).toHaveAttribute("data-proposal-status", "proposed", {
      timeout: 240000, // research delay plus grounded web research
    });
    await expect(proposal).toContainText("Within ₹50,000 per person (requirements version 3)");
    // Web results when configured, otherwise the labelled sample inventory.
    await expect(proposal.locator("[data-source-kind]")).toBeVisible();
    const revision = Number(
      (await proposal.getAttribute("aria-label"))!.replace(/\D+/g, ""),
    );

    const aliceProposal = alice.getByRole("article", {
      name: `Proposal revision ${revision}`,
    });
    await aliceProposal
      .getByRole("button", { name: `Approve revision ${revision}` })
      .click();
    await expect(bob.getByRole("list", { name: "Approvals" })).toContainText(
      "Plan Alice: approved",
      { timeout: 15000 },
    );
    await expect(proposal).toHaveAttribute("data-proposal-status", "proposed");
    await expect(
      alice.getByRole("button", { name: "Prepare calendar preview" }),
    ).toHaveCount(0);

    // Owner revises the proposal: earlier approval no longer counts.
    await aliceProposal.getByRole("button", { name: /^Propose / }).first().click();
    const revised = alice.getByRole("article", {
      name: `Proposal revision ${revision + 1}`,
    });
    await expect(revised.getByRole("list", { name: "Approvals" })).toContainText(
      "Plan Alice: waiting",
    );
    await expect(
      bob.getByRole("button", { name: `Approve revision ${revision + 1}` }),
    ).toBeVisible({ timeout: 15000 });
    await bob
      .getByRole("button", { name: `Approve revision ${revision + 1}` })
      .click();
    await revised
      .getByRole("button", { name: `Approve revision ${revision + 1}` })
      .click();
    // Whichever vote commits last approves it; the other page learns over SSE.
    await expect(revised).toHaveAttribute("data-proposal-status", "approved", {
      timeout: 15000,
    });

    await expect(
      bob.getByRole("button", { name: "Prepare calendar preview" }),
    ).toHaveCount(0);
    await alice.getByRole("button", { name: "Prepare calendar preview" }).click();
    const preview = alice.getByRole("article", { name: "Action preview" });
    await expect(preview).toContainText("None. No invitations are sent.");
    // Creates one real all-day event on the dedicated demo calendar.
    await preview.getByRole("button", { name: "Confirm and create event" }).click();
    await expect(preview).toHaveAttribute("data-action-state", "completed", {
      timeout: 30000,
    });

    await bob.reload();
    await openPlan(bob); // a reload opens the Room tab
    await expect(
      bob.getByRole("article", { name: `Proposal revision ${revision + 1}` }),
    ).toHaveAttribute("data-proposal-status", "approved", { timeout: 20000 });
    await expect(bob.getByRole("article", { name: "Action preview" })).toContainText(
      "event created",
    );
    // Pip leaves by itself 60 s after the call empties.
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
  }
});
