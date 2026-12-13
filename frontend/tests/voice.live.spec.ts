import { writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, expect, test, type Page } from "@playwright/test";
import { BASE_URL } from "./base-url";

declare global {
  interface Window {
    __voicePCs: RTCPeerConnection[];
    __voiceTracks: MediaStreamTrack[];
    __denyMic: boolean;
    __voiceSockets: WebSocket[];
  }
}

async function metrics(page: Page, participant?: string) {
  return page.evaluate(async (id) => {
    const ids = Array.from(
      document.querySelectorAll<HTMLAudioElement>(
        '[data-testid="remote-audio"] audio',
      ),
    )
      .filter((el) => !id || el.dataset.participant === id)
      .flatMap(
        (el) =>
          (el.srcObject as MediaStream | null)
            ?.getAudioTracks()
            .map((t) => t.id) || [],
      );
    const rows = [];
    for (const pc of window.__voicePCs) {
      if (pc.connectionState === "closed") continue;
      const stats = await pc.getStats();
      for (const r of stats.values())
        if (
          r.type === "inbound-rtp" &&
          r.kind === "audio" &&
          (!id || ids.includes(r.trackIdentifier))
        )
          rows.push(r);
    }
    return {
      bytes: rows.reduce((n, r) => n + (r.bytesReceived || 0), 0),
      energy: rows.reduce((n, r) => n + (r.totalAudioEnergy || 0), 0),
      count: rows.length,
    };
  }, participant);
}
async function joinRoom(page: Page, name: string, invite?: string) {
  await page.goto(invite || "/");
  if (!invite) await page.getByRole("button", { name: "Start deciding" }).click();
  await page.getByLabel("Your display name").fill(name);
  const button = page.getByRole("button", {
    name: invite ? "Join room" : "Create room",
    exact: true,
  });
  await expect(button).toBeEnabled({ timeout: 20000 });
  await button.click();
  await expect(page.getByRole("heading", { name: "Travel room" })).toBeVisible({
    timeout: 20000,
  });
}
async function joinVoice(page: Page) {
  await page.getByRole("button", { name: "Join voice", exact: true }).click();
  await expect(page.getByText("Voice connected", { exact: true })).toBeVisible({
    timeout: 30000,
  });
}

test("real LiveKit audio: three clients, receive energy, mute, denial, rejoin and cleanup", async () => {
  test.skip(
    !process.env.VOICE_SMOKE,
    "Opt-in real Firebase + LiveKit synthetic-audio test",
  );
  const soakSeconds = Number(process.env.VOICE_SOAK_SECONDS || "5");
  test.setTimeout(150000 + soakSeconds * 1000);
  const temp = mkdtempSync(join(tmpdir(), "samepage-voice-"));
  const wav = join(temp, "synthetic.wav");
  const rate = 48000,
    samples = rate * 4,
    buffer = Buffer.alloc(44 + samples * 2);
  buffer.write("RIFF");
  buffer.writeUInt32LE(36 + samples * 2, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate * 2, 28);
  buffer.writeUInt16LE(2, 32);
  buffer.writeUInt16LE(16, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(samples * 2, 40);
  for (let i = 0; i < samples; i++) {
    const t = i / rate,
      envelope = 0.6 + 0.4 * Math.sin(t * 2 * Math.PI * 3);
    const sample =
      envelope *
      (0.3 * Math.sin(2 * Math.PI * 220 * t) +
        0.2 * Math.sin(2 * Math.PI * 440 * t) +
        0.1 * Math.sin(2 * Math.PI * 880 * t));
    buffer.writeInt16LE(Math.round(sample * 32767), 44 + i * 2);
  }
  writeFileSync(wav, buffer);
  const browser = await chromium.launch({
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      `--use-file-for-fake-audio-capture=${wav}`,
    ],
  });
  try {
    const contexts = await Promise.all(
      [0, 1, 2].map(() =>
        browser.newContext({
          baseURL: BASE_URL,
          permissions: ["microphone"],
        }),
      ),
    );
    for (const context of contexts)
      await context.addInitScript(() => {
        window.__voicePCs = [];
        window.__voiceTracks = [];
        window.__denyMic = false;
        window.__voiceSockets = [];
        const NativeSocket = window.WebSocket;
        window.WebSocket = class extends NativeSocket {
          constructor(url: string | URL, protocols?: string | string[]) {
            super(url, protocols);
            if (String(url).startsWith("wss:"))
              window.__voiceSockets.push(this);
          }
        };
        const Native = window.RTCPeerConnection;
        window.RTCPeerConnection = class extends Native {
          constructor(config?: RTCConfiguration) {
            super(config);
            window.__voicePCs.push(this);
          }
        };
        const original = navigator.mediaDevices.getUserMedia.bind(
          navigator.mediaDevices,
        );
        navigator.mediaDevices.getUserMedia = async (constraints) => {
          if (window.__denyMic)
            throw new DOMException(
              "Denied by synthetic test",
              "NotAllowedError",
            );
          const stream = await original(constraints);
          window.__voiceTracks.push(...stream.getTracks());
          return stream;
        };
      });
    const [alice, bob, charlie] = await Promise.all(
      contexts.map((c) => c.newPage()),
    );
    await joinRoom(alice, "Voice Alice");
    const invite = await alice.getByLabel("Invitation link").inputValue();
    await joinRoom(bob, "Voice Bob", invite);
    await joinVoice(alice);
    await joinVoice(bob);
    await expect(
      alice.locator('[data-testid="remote-audio"] audio'),
    ).toHaveCount(1, { timeout: 20000 });
    for (const page of [alice, bob])
      await expect
        .poll(async () => (await metrics(page)).energy, { timeout: 20000 })
        .toBeGreaterThan(0);
    await joinRoom(charlie, "Voice Charlie", invite);
    await charlie.evaluate(() => {
      window.__denyMic = true;
    });
    await charlie
      .getByRole("button", { name: "Join voice", exact: true })
      .click();
    await expect(charlie.getByRole("alert")).toContainText(
      "Microphone permission denied",
    );
    await expect(
      charlie.locator('[data-testid="remote-audio"] audio'),
    ).toHaveCount(0);
    await charlie.evaluate(() => {
      window.__denyMic = false;
    });
    await joinVoice(charlie);
    for (const page of [alice, bob, charlie]) {
      await expect(
        page.locator('[data-testid="remote-audio"] audio'),
      ).toHaveCount(2, { timeout: 20000 });
      await expect
        .poll(async () => (await metrics(page)).count, { timeout: 20000 })
        .toBe(2);
      await expect
        .poll(async () => (await metrics(page)).energy, { timeout: 20000 })
        .toBeGreaterThan(0);
    }
    const aliceId = await alice
      .locator("[data-voice-participant]")
      .filter({ hasText: "Voice Alice (you)" })
      .getAttribute("data-voice-participant");
    await expect
      .poll(
        async () =>
          bob
            .locator(`[data-voice-participant="${aliceId}"]`)
            .getAttribute("data-speaking"),
        { timeout: 20000 },
      )
      .toBe("true");
    await alice
      .getByRole("button", { name: "Mute microphone", exact: true })
      .click();
    await expect(
      bob.locator(`[data-voice-participant="${aliceId}"]`),
    ).toHaveAttribute("data-muted", "true", { timeout: 10000 });
    await expect(
      bob.locator(`[data-voice-participant="${aliceId}"]`),
    ).toHaveAttribute("data-speaking", "false");
    // Drain in-flight packets, then prove muting outgoing speech preserves incoming audio.
    await alice.waitForTimeout(1500);
    const incoming = await metrics(alice),
      muted = await metrics(bob, aliceId!);
    await alice.waitForTimeout(3000);
    expect((await metrics(alice)).energy).toBeGreaterThan(incoming.energy);
    expect((await metrics(bob, aliceId!)).energy - muted.energy).toBeLessThan(
      0.0001,
    );
    await alice
      .getByRole("button", { name: "Unmute microphone", exact: true })
      .click();
    await expect
      .poll(async () => (await metrics(bob, aliceId!)).energy, {
        timeout: 20000,
      })
      .toBeGreaterThan(muted.energy);
    await bob.getByRole("button", { name: "Leave voice", exact: true }).click();
    await expect(bob.locator('[data-testid="remote-audio"] audio')).toHaveCount(
      0,
    );
    expect(
      await bob.evaluate(() =>
        window.__voiceTracks.every((t) => t.readyState === "ended"),
      ),
    ).toBe(true);
    await joinVoice(bob);
    for (const page of [alice, bob, charlie])
      await expect(
        page.locator('[data-testid="remote-audio"] audio'),
      ).toHaveCount(2, { timeout: 20000 });
    // Close the actual LiveKit signal socket and require a new connection.
    const socketCount = await bob.evaluate(() => {
      const sockets = window.__voiceSockets;
      for (const socket of sockets)
        if (socket.readyState === WebSocket.OPEN) socket.close();
      return sockets.length;
    });
    await expect
      .poll(() => bob.evaluate(() => window.__voiceSockets.length), {
        timeout: 30000,
      })
      .toBeGreaterThan(socketCount);
    await expect(bob.getByText("Voice connected", { exact: true })).toBeVisible(
      { timeout: 30000 },
    );
    await expect(bob.locator('[data-testid="remote-audio"] audio')).toHaveCount(
      2,
    );
    const start = Date.now();
    let iterations = 0;
    while (Date.now() - start < soakSeconds * 1000) {
      const before = await metrics(bob);
      await bob.waitForTimeout(5000);
      await expect(
        bob.getByText("Voice connected", { exact: true }),
      ).toBeVisible();
      expect((await metrics(bob)).energy).toBeGreaterThan(before.energy);
      iterations++;
    }
    console.log(
      `Synthetic media soak: ${iterations} checks across ${Math.round((Date.now() - start) / 1000)} seconds.`,
    );
    await charlie
      .getByRole("button", { name: "Leave room", exact: true })
      .click();
    await expect(
      charlie.getByRole("heading", { name: "Room audio" }),
    ).not.toBeVisible();
    expect(
      await charlie.evaluate(() =>
        window.__voiceTracks.every((t) => t.readyState === "ended"),
      ),
    ).toBe(true);
    for (const page of [alice, bob])
      await expect(
        page.locator('[data-testid="remote-audio"] audio'),
      ).toHaveCount(1, { timeout: 20000 });
  } finally {
    await browser.close();
    rmSync(temp, { recursive: true, force: true });
  }
});
