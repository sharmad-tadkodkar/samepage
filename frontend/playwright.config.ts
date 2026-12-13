import { defineConfig } from "@playwright/test";
import { BASE_URL, DEPLOYED } from "./tests/base-url";

const apiPort = Number(process.env.SAMEPAGE_API_PORT || "8000");
if (!Number.isInteger(apiPort) || apiPort < 1 || apiPort > 65535) throw new Error("Invalid SAMEPAGE_API_PORT");

export default defineConfig({
  testDir: "./tests",
  timeout: 45_000,
  workers: 1,
  // Reduced motion skips the Pip intro and the 3D scene, so tests reach the lobby at once.
  use: { baseURL: BASE_URL, trace: "off", screenshot: "off", video: "off", reducedMotion: "reduce" },
  // A deployed target needs no local servers.
  webServer: DEPLOYED ? [] : [
    {
      command: `../.venv/bin/python -m uvicorn app:app --app-dir .. --host 127.0.0.1 --port ${apiPort}`,
      url: `http://127.0.0.1:${apiPort}/health`,
      reuseExistingServer: true,
    },
    { command: "npm run dev", url: "http://127.0.0.1:5173", reuseExistingServer: true },
  ],
});
