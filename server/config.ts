import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

/** Load .env without a dependency. Real environment variables win. */
function loadDotEnv() {
  const file = resolve(process.cwd(), ".env");
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (!m || line.trim().startsWith("#")) continue;
    if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

export type BotMode = "fixture" | "grok";

export interface Config {
  port: number;
  publicBaseUrl: string;
  internalBaseUrl: string;
  dataDir: string;
  sessionSecret: string;
  botMode: BotMode;
  booking: { url: string; key: string };
  response: { url: string; key: string };
  fixtureKey: string;
  fixtureDelayMs: number;
  runOverdueSeconds: number;
  cadSimApiKey: string;
  cadInboundSecret: string;
  cadSimBaseUrl: string;
  telemetryIntervalMs: number;
  telemetryStaleSeconds: number;
  workerIntervalMs: number;
  demoLinks: boolean;
}

export function loadConfig(overrides: Partial<Config> = {}): Config {
  loadDotEnv();
  const env = process.env;
  const port = Number(overrides.port ?? env.PORT ?? 8787);
  const internalBaseUrl = overrides.internalBaseUrl ?? `http://127.0.0.1:${port}`;
  const botMode: BotMode = (overrides.botMode ?? (env.BOT_MODE === "grok" ? "grok" : "fixture")) as BotMode;
  const fixtureKey = overrides.fixtureKey ?? env.FIXTURE_BOT_KEY ?? "fixture-local-key";
  const cfg: Config = {
    port,
    publicBaseUrl: (env.PUBLIC_BASE_URL ?? `http://localhost:${port}`).replace(/\/$/, ""),
    internalBaseUrl,
    dataDir: env.DATA_DIR ?? "./data",
    sessionSecret: env.SESSION_SECRET ?? "dev-only-session-secret-change-me",
    botMode,
    booking:
      botMode === "grok"
        ? { url: env.GROK_BOOKING_WEBHOOK_URL ?? "", key: env.GROK_BOOKING_WEBHOOK_KEY ?? "" }
        : { url: `${internalBaseUrl}/fixture-bot/booking`, key: fixtureKey },
    response:
      botMode === "grok"
        ? { url: env.GROK_RESPONSE_WEBHOOK_URL ?? "", key: env.GROK_RESPONSE_WEBHOOK_KEY ?? "" }
        : { url: `${internalBaseUrl}/fixture-bot/response`, key: fixtureKey },
    fixtureKey,
    fixtureDelayMs: Number(env.FIXTURE_BOT_DELAY_MS ?? 1200),
    runOverdueSeconds: Number(env.RUN_OVERDUE_SECONDS ?? 120),
    cadSimApiKey: env.CAD_SIM_API_KEY ?? "dev-cad-sim-key",
    cadInboundSecret: env.CAD_INBOUND_SECRET ?? "dev-cad-inbound-secret",
    cadSimBaseUrl: `${internalBaseUrl}/cad-sim/api`,
    telemetryIntervalMs: Number(env.TELEMETRY_REPLAY_INTERVAL_MS ?? 4000),
    telemetryStaleSeconds: Number(env.TELEMETRY_STALE_SECONDS ?? 45),
    workerIntervalMs: 400,
    demoLinks: env.DEMO_LINKS !== "off",
    ...overrides,
  };
  // When public base differs from the internal one, decision URLs given to Grok use the public origin.
  if (overrides.publicBaseUrl) cfg.publicBaseUrl = overrides.publicBaseUrl;
  return cfg;
}
