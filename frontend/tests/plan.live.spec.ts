import { expect, test, type Browser, type Page } from "@playwright/test";
import { changeSpeech, participant, speak } from "./voice-helpers";

async function confirmBudget(owner: Page, amount: string) {
  const pending = owner.getByRole("article", {
    name: `₹${amount} per person`,
    exact: true,
  });
  await expect(pending).toContainText("pending", { timeout: 30000 });
  await expect(pending).toContainText("Plan Bob");
  await pending.getByRole("button", { name: "Confirm as group budget" }).click();
  await expect(pending).toContainText("confirmed");
}

test("Phase 5: spoken correction makes running research stale; revised proposal needs unanimous approval", async () => {
  test.skip(
    !process.env.PLAN_SMOKE,
    "Requires real worker, BOARD_TEST_WAV_DIR and backend RESEARCH_DELAY_SECONDS=45",
  );
  test.setTimeout(360000);
  const browsers: Browser[] = [];
  try {
    const alice = await participant(browsers, "alice", "Plan Alice");
    let bob = await participant(
      browsers,
      "budget",
      "Plan Bob",
      await alice.getByLabel("Invitation link").inputValue(),
    );
    await alice.getByRole("button", { name: "Start AI", exact: true }).click();
    await expect(alice.getByText("AI idle", { exact: true })).toBeVisible({
      timeout: 40000,
    });
    await speak(bob);
    await confirmBudget(alice, "60,000");
    // Ready Bob's correction clip before research starts, so the correction
    // lands while the job is still running.
    bob = await changeSpeech(bob, "correction", browsers);

    const research = alice.getByRole("button", { name: "Research options" });
    await research.click();
    const jobs = alice.getByRole("list", { name: "Research jobs" });
    const first = jobs.getByRole("listitem").first();
    await expect(first).toContainText("₹60,000 per person (version 2)");
    await expect(first).toHaveAttribute("data-job-status", /queued|running/);

    await speak(bob);
    await confirmBudget(alice, "45,000");
    await expect(alice.getByText(/Requirements version 3\./)).toBeVisible();
    await expect(first).toHaveAttribute("data-job-status", "stale", {
      timeout: 60000,
    });
    await expect(alice.getByRole("article", { name: /^Proposal revision/ })).toHaveCount(0);

    await research.click();
    const proposal = bob.getByRole("article", { name: /^Proposal revision/ });
    await expect(proposal).toHaveAttribute("data-proposal-status", "proposed", {
      timeout: 70000,
    });
    await expect(proposal).toContainText("Within ₹45,000 per person (requirements version 3)");
    await expect(proposal).toContainText("Excluded over budget");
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
    await expect(revised).toHaveAttribute("data-proposal-status", "approved");

    await expect(
      bob.getByRole("button", { name: "Prepare calendar preview" }),
    ).toHaveCount(0);
    await alice.getByRole("button", { name: "Prepare calendar preview" }).click();
    const preview = alice.getByRole("article", { name: "Action preview" });
    await expect(preview).toContainText("Not connected. No event will be created.");
    await preview.getByRole("button", { name: "Confirm preview" }).click();
    await expect(preview).toHaveAttribute("data-action-state", "ready");

    await bob.reload();
    await expect(
      bob.getByRole("article", { name: `Proposal revision ${revision + 1}` }),
    ).toHaveAttribute("data-proposal-status", "approved", { timeout: 20000 });
    await expect(bob.getByRole("article", { name: "Action preview" })).toContainText(
      "External execution is not enabled yet.",
    );
    await alice.getByRole("button", { name: "Stop AI", exact: true }).click();
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
  }
});
