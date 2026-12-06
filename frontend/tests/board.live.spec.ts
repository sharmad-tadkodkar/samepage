import { join } from "node:path";
import {
  chromium,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

type Storage = Awaited<ReturnType<BrowserContext["storageState"]>>;

async function voiceBrowser(
  file: string,
  browsers: Browser[],
  storageState?: Storage,
) {
  const browser = await chromium.launch({
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${join(process.env.BOARD_TEST_WAV_DIR!, file + ".wav")}`,
    ],
  });
  browsers.push(browser);
  return browser.newContext({
    baseURL: "http://127.0.0.1:5173",
    permissions: ["microphone"],
    storageState,
  });
}

async function joinVoice(page: Page) {
  await page.getByRole("button", { name: "Join voice", exact: true }).click();
  await expect(page.getByText("Voice connected", { exact: true })).toBeVisible({
    timeout: 30000,
  });
  if (!(await page.getByRole("checkbox").isChecked()))
    await page.getByRole("checkbox").click();
  await expect(page.getByRole("checkbox")).toBeChecked({ timeout: 10000 });
}

async function participant(
  browsers: Browser[],
  file: string,
  name: string,
  invite?: string,
) {
  const context = await voiceBrowser(file, browsers);
  const page = await context.newPage();
  await page.goto(invite ?? "/");
  await page.getByLabel("Your display name").fill(name);
  await page
    .getByRole("button", {
      name: invite ? "Join room" : "Create room",
      exact: true,
    })
    .click();
  await expect(page.getByText("Room synced", { exact: true })).toBeVisible({
    timeout: 20000,
  });
  await joinVoice(page);
  return page;
}

async function changeSpeech(page: Page, file: string, browsers: Browser[]) {
  const context = page.context();
  const url = page.url();
  const storage = await context.storageState({ indexedDB: true });
  await page.getByRole("button", { name: "Leave voice", exact: true }).click();
  await context.close();
  const nextContext = await voiceBrowser(file, browsers, storage);
  const next = await nextContext.newPage();
  await next.goto(url);
  await expect(next.getByText("Room synced", { exact: true })).toBeVisible({
    timeout: 20000,
  });
  await joinVoice(next);
  return next;
}

async function speak(page: Page) {
  await page.getByRole("button", { name: "Talk to AI", exact: true }).click();
  await expect(page.getByText("AI listening", { exact: true })).toBeVisible({
    timeout: 30000,
  });
  await expect(
    page.getByRole("button", { name: "Send turn", exact: true }),
  ).toBeEnabled({ timeout: 12000 });
  // Chromium loops the fixture. Allow two complete cycles to cover its rolling offset.
  await page.waitForTimeout(14500);
  await page
    .getByRole("button", { name: "Send turn", exact: true })
    .click({ timeout: 3000 });
}

test("spoken preferences and budget sync with provenance, correction and conflict", async () => {
  test.skip(
    !process.env.BOARD_SMOKE,
    "Requires real worker and BOARD_TEST_WAV_DIR",
  );
  test.setTimeout(220000);
  const browsers: Browser[] = [];
  try {
    let alice = await participant(browsers, "alice", "Board Alice");
    let bob = await participant(
      browsers,
      "bob",
      "Board Bob",
      await alice.getByLabel("Invitation link").inputValue(),
    );
    await alice.getByRole("button", { name: "Start AI", exact: true }).click();
    await expect(alice.getByText("AI idle", { exact: true })).toBeVisible({
      timeout: 40000,
    });
    await speak(alice);
    const tokyo = bob.getByRole("article", { name: /^(Tokyo|Tokyo, Japan)$/i });
    await expect(tokyo).toContainText("Board Alice · revision 1 · from voice", {
      timeout: 25000,
    });
    await expect(tokyo).toContainText("personal");
    await speak(bob);
    await expect(
      alice.getByRole("article", { name: /^(Goa|Goa, India)$/i }),
    ).toContainText("Board Bob · revision 1 · from voice", { timeout: 25000 });
    bob = await changeSpeech(bob, "budget", browsers);
    await speak(bob);
    const pending = alice.getByRole("article", {
      name: "₹60,000 per person",
      exact: true,
    });
    await expect(pending).toContainText("pending", { timeout: 25000 });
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
    await bob.getByLabel("Proposal name").fill("Weekend draft");
    await bob.getByLabel("Estimated cost per person (INR)").fill("70000");
    await bob.getByRole("button", { name: "Add draft proposal" }).click();
    await expect(
      alice.getByText("Over the confirmed budget by ₹15,000 per person."),
    ).toBeVisible({ timeout: 15000 });
    alice = await changeSpeech(alice, "ambiguous", browsers);
    await speak(alice);
    await expect(alice.getByText("AI speaking", { exact: true })).toBeVisible({
      timeout: 15000,
    });
    await expect(alice.getByText("AI idle", { exact: true })).toBeVisible({
      timeout: 20000,
    });
    await expect(alice.locator('[data-board-entry="constraint"]')).toHaveCount(
      1,
    );
    await bob.reload();
    await expect(corrected).toContainText("confirmed", { timeout: 20000 });
    await expect(
      bob.getByText("Over the confirmed budget by ₹15,000 per person."),
    ).toBeVisible();
    await alice.getByRole("button", { name: "Stop AI", exact: true }).click();
    await expect(
      alice.getByText("AI disconnected", { exact: true }),
    ).toBeVisible({ timeout: 15000 });
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
  }
});
