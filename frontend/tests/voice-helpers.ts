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
}

/** Host only: turn Pip on for the room (the host is opted in by doing so). */
export async function turnOnPip(page: Page) {
  await page.getByLabel("Pip on for this room").click();
  await page.getByRole("button", { name: "Turn on Pip", exact: true }).click();
  await expect(page.getByRole("button", { name: /^Pip on · hears/ })).toBeVisible({
    timeout: 15000,
  });
}

/** The Plan page holds draft proposals, research, approvals and the calendar preview. */
export async function openPlan(page: Page) {
  await page.getByRole("tab", { name: /^Plan/ }).click();
  await expect(page.getByRole("region", { name: "Trip planning" })).toBeVisible();
}

/** The Room page holds the decision board (visible after joining voice). */
export async function openRoom(page: Page) {
  await page.getByRole("tab", { name: /^Room/ }).click();
}

export async function openNotes(page: Page) {
  await page.getByRole("tab", { name: /^Notes/ }).click();
  await expect(page.getByRole("region", { name: "Transcript" })).toBeVisible();
}

/** The invitation link, opening the Invite popover if it was closed. */
export async function inviteLink(page: Page) {
  const field = page.getByLabel("Invitation link");
  if (!(await field.isVisible())) await page.getByRole("button", { name: "Invite" }).click();
  return field.inputValue();
}

export async function openPeople(page: Page) {
  const people = page.getByRole("button", { name: "People" });
  if ((await people.getAttribute("aria-expanded")) !== "true") await people.click();
}

/** Creator turns Pip on; others opt in from the prompt unless optIn is false. */
export async function participant(
  browsers: Browser[],
  file: string,
  name: string,
  invite?: string,
  optIn = true,
) {
  const context = await voiceBrowser(file, browsers);
  const page = await context.newPage();
  await page.goto(invite ?? "/");
  if (!invite) await page.getByRole("button", { name: "Start deciding" }).click();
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
  if (!invite) await turnOnPip(page);
  else if (optIn) {
    await page.getByRole("button", { name: "Let Pip hear me", exact: true }).click();
    await expect(page.getByLabel("Let Pip hear me")).toBeChecked({ timeout: 10000 });
  } else await page.getByRole("button", { name: "Not now", exact: true }).click();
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

/** Wait until Pip hears this person. Chromium loops the clip (3 s lead, ~60 s tail),
 * so the next pass is transcribed; call quiet() once its effect is seen. */
export async function speak(page: Page) {
  const unmute = page.getByRole("button", { name: "Unmute microphone" });
  if (await unmute.isVisible()) await unmute.click();
  await expect(page.locator('.pet[data-mood="listening"]')).toBeVisible({
    timeout: 60000,
  });
}

/** Mute so the looping clip is not heard again (repeats would bump revisions). */
export async function quiet(page: Page) {
  await page.getByRole("button", { name: "Mute microphone" }).click();
}

/** A spoken effect lands within one loop of the clip plus STT and model time. */
export const HEARD = 100000;
