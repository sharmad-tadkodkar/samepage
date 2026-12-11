import { join } from "node:path";
import {
  chromium,
  expect,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";
import { BASE_URL } from "./base-url";

type Storage = Awaited<ReturnType<BrowserContext["storageState"]>>;

export async function voiceBrowser(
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
    baseURL: BASE_URL,
    permissions: ["microphone"],
    storageState,
  });
}

export async function joinVoice(page: Page) {
  await page.getByRole("button", { name: "Join voice", exact: true }).click();
  await expect(page.getByText("Voice connected", { exact: true })).toBeVisible({
    timeout: 30000,
  });
  if (!(await page.getByRole("checkbox").isChecked()))
    await page.getByRole("checkbox").click();
  await expect(page.getByRole("checkbox")).toBeChecked({ timeout: 10000 });
}

export async function participant(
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

export async function changeSpeech(page: Page, file: string, browsers: Browser[]) {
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

export async function speak(page: Page) {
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
