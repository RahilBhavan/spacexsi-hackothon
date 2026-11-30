import { serve, type ServerType } from "@hono/node-server";
import { createServer } from "node:net";
import { loadConfig, type Config } from "../../server/config.ts";
import { createApp } from "../../server/app.ts";
import { runToken } from "../../server/domain/runs.ts";

process.env.LOG_QUIET = "1";

async function freePort(): Promise<number> {
  return new Promise((res) => {
    const s = createServer();
    s.listen(0, () => {
      const p = (s.address() as { port: number }).port;
      s.close(() => res(p));
    });
  });
}

export interface Harness {
  base: string;
  cfg: Config;
  ctx: ReturnType<typeof createApp>["ctx"];
  as: (userId: string) => Promise<Client>;
  token: (runId: string) => string;
  waitFor: <T>(fn: () => Promise<T | undefined | null | false>, label: string, ms?: number) => Promise<T>;
  close: () => Promise<void>;
}

export interface Client {
  get: (path: string) => Promise<any>;
  post: (path: string, body?: unknown) => Promise<{ status: number; body: any }>;
}

export async function startHarness(overrides: Partial<Config> = {}): Promise<Harness> {
  const port = await freePort();
  const cfg = loadConfig({ port, dataDir: ":memory:", botMode: "fixture", fixtureDelayMs: 30, telemetryIntervalMs: 80, workerIntervalMs: 50, runOverdueSeconds: 2, sessionSecret: "test-secret", ...overrides });
  cfg.publicBaseUrl = `http://127.0.0.1:${port}`;
  const { app, ctx, startWorker, stop } = createApp(cfg);
  const server: ServerType = serve({ fetch: app.fetch, port, hostname: "127.0.0.1" });
  startWorker();
  const base = `http://127.0.0.1:${port}`;

  const as = async (userId: string): Promise<Client> => {
    const links = (await (await fetch(`${base}/api/demo/links`)).json()) as { links: Array<{ id: string; href: string }> };
    const link = links.links.find((l) => l.id === userId)!;
    const res = await fetch(base + link.href, { redirect: "manual" });
    const cookie = res.headers.get("set-cookie")!.split(";")[0];
    return {
      get: async (path) => (await fetch(base + path, { headers: { cookie } })).json(),
      post: async (path, body) => {
        const r = await fetch(base + path, { method: "POST", headers: { cookie, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) });
        return { status: r.status, body: await r.json() };
      },
    };
  };
  const waitFor: Harness["waitFor"] = async (fn, label, ms = 6000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const v = await fn();
      if (v) return v as any;
      await new Promise((r) => setTimeout(r, 40));
    }
    throw new Error(`Timed out waiting for ${label}`);
  };
  return {
    base, cfg, ctx, as, waitFor,
    token: (runId) => runToken(ctx, ctx.db.get("SELECT * FROM workflow_runs WHERE id = ?", runId)!),
    close: async () => {
      stop();
      await new Promise<void>((r) => server.close(() => r()));
      ctx.db.close();
      ctx.cadDb.close();
    },
  };
}
