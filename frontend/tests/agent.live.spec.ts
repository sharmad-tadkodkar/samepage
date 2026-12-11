import { chromium, expect, test, type Page } from "@playwright/test";
import { BASE_URL } from "./base-url";

async function agentEnergy(page: Page, human = false) {
  return page.evaluate(async (human) => {
    const elements = Array.from(
      document.querySelectorAll<HTMLAudioElement>(
        '[data-testid="remote-audio"] audio',
      ),
    ).filter((el) =>
      human
        ? el.dataset.participant !== "samepage-ai"
        : el.dataset.participant === "samepage-ai",
    );
    const ids = elements.flatMap(
      (audio) =>
        (audio.srcObject as MediaStream | null)
          ?.getAudioTracks()
          .map((t) => t.id) || [],
    );
    let energy = 0;
    for (const pc of window.__voicePCs || []) {
      if (pc.connectionState === "closed") continue;
      for (const stat of (await pc.getStats()).values()) {
        if (
          stat.type === "inbound-rtp" &&
          stat.kind === "audio" &&
          ids.includes(stat.trackIdentifier)
        )
          energy += stat.totalAudioEnergy || 0;
      }
    }
    return energy;
  }, human);
}

test("Phase 3: real Gemini audio, explicit floor, interruption, consent and human continuity", async () => {
  test.skip(
    !process.env.AGENT_SMOKE,
    "Requires real worker and synthetic speech WAV via AGENT_TEST_WAV",
  );
  test.setTimeout(180000);
  const wav = process.env.AGENT_TEST_WAV;
  if (!wav)
    throw Error("Set AGENT_TEST_WAV to a synthetic spoken question WAV");
  const browser = await chromium.launch({
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${wav}`,
    ],
  });
  try {
    const pages: Page[] = [];
    for (const name of ["AI Alice", "AI Bob"]) {
      const context = await browser.newContext({
        baseURL: BASE_URL,
        permissions: ["microphone"],
      });
      await context.addInitScript(() => {
        window.__voicePCs = [];
        const Native = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends Native {
          constructor(config?: RTCConfiguration) {
            super(config);
            window.__voicePCs.push(this);
          }
        };
      });
      const page = await context.newPage();
      await page.goto(
        pages.length
          ? await pages[0].getByLabel("Invitation link").inputValue()
          : "/",
      );
      await page.getByLabel("Your display name").fill(name);
      const enter = page.getByRole("button", {
        name: pages.length ? "Join room" : "Create room",
        exact: true,
      });
      await expect(enter).toBeEnabled({ timeout: 20000 });
      await enter.click();
      await expect(
        page.getByRole("heading", { name: "Travel room" }),
      ).toBeVisible({ timeout: 20000 });
      await page
        .getByRole("button", { name: "Join voice", exact: true })
        .click();
      await expect(
        page.getByText("Voice connected", { exact: true }),
      ).toBeVisible({ timeout: 30000 });
      pages.push(page);
    }
    const [alice, bob] = pages;
    await expect(
      bob.getByRole("button", { name: "Start AI", exact: true }),
    ).toBeDisabled();
    await alice.getByRole("checkbox").click();
    await expect(alice.getByRole("checkbox")).toBeChecked({ timeout: 10000 });
    await alice.getByRole("button", { name: "Start AI", exact: true }).click();
    await expect(alice.getByText("AI idle", { exact: true })).toBeVisible({
      timeout: 40000,
    });
    await alice.waitForTimeout(3000);
    expect(await agentEnergy(alice)).toBe(0); // no unsolicited greeting
    await alice
      .getByRole("button", { name: "Talk to AI", exact: true })
      .click();
    if (process.env.AGENT_EXPECT_FAILURE) {
      await expect(alice.getByText("AI error", { exact: true })).toBeVisible({
        timeout: 30000,
      });
      const before = await agentEnergy(bob, true);
      await bob.waitForTimeout(3000);
      expect(await agentEnergy(bob, true)).toBeGreaterThan(before + 0.001);
      await expect(
        bob.getByText("Voice connected", { exact: true }),
      ).toBeVisible();
      await bob.getByRole("button", { name: "Stop AI", exact: true }).click();
      await expect(
        bob.getByText("AI disconnected", { exact: true }),
      ).toBeVisible({ timeout: 15000 });
      console.log("Provider failure visible; human decoded speech continues.");
      return;
    }
    await expect(alice.getByText("AI listening", { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await expect(
      bob.getByText("Selected speaker: AI Alice", { exact: true }),
    ).toBeVisible();
    await expect(alice.getByRole("alert")).toHaveCount(0);
    await expect(
      bob.getByRole("button", { name: "Talk to AI", exact: true }),
    ).toBeDisabled();
    await alice.waitForTimeout(10000); // synthetic spoken input; both human tracks are publishing
    const beforeReply = await Promise.all(
      pages.map((page) => agentEnergy(page)),
    );
    const committed = Date.now();
    await alice.getByRole("button", { name: "Send turn", exact: true }).click();
    await expect(alice.getByRole("alert")).toHaveCount(0);
    for (let i = 0; i < pages.length; i++)
      await expect
        .poll(() => agentEnergy(pages[i]), { timeout: 30000 })
        .toBeGreaterThan(beforeReply[i] + 0.01);
    console.log(
      `Gemini first decoded audio observed after commit: ${Date.now() - committed} ms (polling upper bound).`,
    );
    const interrupted = Date.now();
    await alice
      .getByRole("button", { name: "Interrupt AI", exact: true })
      .click();
    const localAudio = alice.locator('audio[data-participant="samepage-ai"]');
    if (await localAudio.count())
      await expect(localAudio).toHaveJSProperty("muted", true);
    await expect(
      alice.getByText("AI interrupted", { exact: true }),
    ).toBeVisible({ timeout: 15000 });
    console.log(
      `Interruption confirmed in UI: ${Date.now() - interrupted} ms.`,
    );
    await alice.waitForTimeout(1000);
    const stopped = await agentEnergy(bob);
    await alice.waitForTimeout(2500);
    expect(await agentEnergy(bob)).toBeLessThanOrEqual(stopped + 0.0001);
    await alice
      .getByRole("button", { name: "Talk to AI", exact: true })
      .click();
    await expect(alice.getByText("AI listening", { exact: true })).toBeVisible({
      timeout: 30000,
    });
    await alice.getByRole("checkbox").click();
    await expect(alice.getByRole("checkbox")).not.toBeChecked({
      timeout: 10000,
    });
    await expect
      .poll(
        async () =>
          await alice
            .getByRole("button", { name: "Send turn", exact: true })
            .isEnabled(),
        { timeout: 10000 },
      )
      .toBe(false);
    await expect(alice.getByText(/^AI (interrupted|error)$/)).toBeVisible({
      timeout: 15000,
    });
    for (const page of pages)
      await expect(
        page.getByText("Voice connected", { exact: true }),
      ).toBeVisible();
    const humanBefore = await agentEnergy(bob, true);
    await bob.waitForTimeout(3000);
    expect(await agentEnergy(bob, true)).toBeGreaterThan(humanBefore + 0.001);
    await bob.getByRole("button", { name: "Stop AI", exact: true }).click();
    await expect(bob.getByText("AI disconnected", { exact: true })).toBeVisible(
      { timeout: 15000 },
    );
    for (const page of pages)
      await expect(
        page.locator('[data-testid="remote-audio"] audio'),
      ).toHaveCount(1, { timeout: 15000 });
    await expect(alice.getByText("AI disconnected", {exact:true})).toBeVisible();
    await alice.getByRole("checkbox").click();
    await expect(alice.getByRole("checkbox")).toBeChecked({timeout:10000});
    await alice.waitForTimeout(2000); // allow the completed dispatch to close
    await alice.getByRole("button", {name:"Start AI",exact:true}).click();
    await expect(alice.getByText("AI idle", {exact:true})).toBeVisible({timeout:40000});
    await expect(alice.locator('[data-voice-participant="samepage-ai"]')).toHaveCount(1);
    await alice.getByRole("button", {name:"Stop AI",exact:true}).click();
    await expect(alice.getByText("AI disconnected", {exact:true})).toBeVisible({timeout:15000});

  } finally {
    await browser.close();
  }
});
