import { defineConfig, devices } from "@playwright/test";

const PORT = 8911;

export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    command: "rm -rf data/e2e && node --disable-warning=ExperimentalWarning server/index.ts",
    url: `http://127.0.0.1:${PORT}/api/health`,
    reuseExistingServer: false,
    env: {
      PORT: String(PORT),
      DATA_DIR: "data/e2e",
      PUBLIC_BASE_URL: `http://127.0.0.1:${PORT}`,
      BOT_MODE: "fixture",
      FIXTURE_BOT_DELAY_MS: "600",
      TELEMETRY_REPLAY_INTERVAL_MS: "700",
      RUN_OVERDUE_SECONDS: "120",
      LOG_QUIET: "1",
    },
  },
});
