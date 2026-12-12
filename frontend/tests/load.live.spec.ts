import { expect, test, type Browser, type Page } from "@playwright/test";
import { HEARD, inviteLink, openNotes, openRoom, participant, quiet, speak } from "./voice-helpers";

// Clip file (and lower-cased display name) -> a phrase from its line, as Chirp 3 transcribes it.
// The host's clip is the wake question: "Hey Pip, which month is best for a beach trip to Goa?"
const SPEAKERS: [string, string][] = [
  ["asha", "beach trip to Goa"],
  ["bilal", "old forts of Jaipur"],
  ["chitra", "houseboat"],
  ["dev", "hills of Manali"],
  ["esha", "street food"],
  ["farhan", "tea gardens"],
  ["gauri", "Andaman Islands"],
  ["hari", "Pondicherry"],
  ["indu", "sunrise"],
  ["rohan", "camel"],
  ["kavya", "month of December"],
  ["leela", "swimming pool"],
];
const display = (file: string) => file[0].toUpperCase() + file.slice(1);

test("always-on Pip under load: 12 opted-in speakers in one room", async () => {
  test.skip(
    !process.env.LOAD_SMOKE,
    "Runs 12 real Speech-to-Text streams; needs the real worker and BOARD_TEST_WAV_DIR",
  );
  test.setTimeout(900000);
  const browsers: Browser[] = [];
  try {
    // One Chromium per person: the fake-mic WAV is a launch flag. Joins run one at a
    // time, which staggers the 12 launches so a laptop is not hit by all at once.
    const host = await participant(browsers, SPEAKERS[0][0], display(SPEAKERS[0][0]));
    const invite = await inviteLink(host);
    const pages: Page[] = [host];
    for (const [file] of SPEAKERS.slice(1))
      pages.push(await participant(browsers, file, display(file), invite));

    await expect(host.getByRole("button", { name: "Pip on · hears 12 of 12" })).toBeVisible({
      timeout: 60000,
    });
    // People join unmuted, so all 12 streams are open by now; speak() only waits for Pip.
    // shortcut: utterances follow the staggered joins (~8 s apart), not true overlap;
    // align clip phases if simultaneous speech must be measured.
    await Promise.all(pages.map(speak));

    await openNotes(host);
    const transcript = host.getByRole("region", { name: "Transcript" });
    await Promise.all(
      SPEAKERS.map(([file, phrase]) =>
        expect(
          transcript
            .getByRole("listitem")
            .filter({ hasText: new RegExp(`\\b${display(file)}\\b.*${phrase}`, "i") })
            .first(),
        ).toBeVisible({ timeout: HEARD }),
      ),
    );
    await expect(
      host.getByRole("listitem", { name: "Pip answer" }).filter({ hasText: "Asha asked:" }).first(),
    ).toBeVisible({ timeout: HEARD });
    await Promise.all(pages.map(quiet));

    // The host turns Pip off; it leaves the call.
    await openRoom(host);
    await host.getByLabel("Pip on for this room").click();
    await expect(host.getByRole("button", { name: /^Pip on/ })).toHaveCount(0);
    await expect(host.locator('[data-voice-participant="samepage-ai"]')).toHaveCount(0, {
      timeout: 20000,
    });
  } finally {
    await Promise.all(browsers.map((browser) => browser.close()));
  }
});
