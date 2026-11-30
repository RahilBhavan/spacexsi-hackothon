import { Hono } from "hono";
import { serveStatic } from "@hono/node-server/serve-static";
import { existsSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import type { Config } from "./config.ts";
import type { Ctx } from "./context.ts";
import { APP_SCHEMA, CAD_SCHEMA, Db } from "./db.ts";
import { seed } from "./seed.ts";
import { HttpError, log } from "./util.ts";
import type { Env } from "./auth.ts";
import { authRoutes, botRoutes, customerRoutes, integrationRoutes, opsRoutes, sessionRoutes } from "./routes/api.ts";
import { cadSimRoutes } from "./routes/cadsim.ts";
import { fixtureBotRoutes } from "./routes/fixtureBot.ts";
import { deliverDueRuns } from "./domain/runs.ts";
import { syncDueCad } from "./domain/cad.ts";
import { tickTelemetry } from "./domain/telemetry.ts";

export function openDatabases(cfg: Config) {
  const db = new Db(cfg.dataDir === ":memory:" ? ":memory:" : join(cfg.dataDir, "app.db"));
  const cadDb = new Db(cfg.dataDir === ":memory:" ? ":memory:" : join(cfg.dataDir, "cad-sim.db"));
  db.exec(APP_SCHEMA);
  cadDb.exec(CAD_SCHEMA);
  if (!db.get("SELECT 1 FROM users LIMIT 1")) seed(db);
  return { db, cadDb };
}

export function createApp(cfg: Config) {
  const { db, cadDb } = openDatabases(cfg);
  let wake: () => void = () => {};
  const ctx: Ctx = { cfg, db, cadDb, kick: () => wake() };

  const app = new Hono<Env>();
  app.use("*", async (c, next) => {
    const rid = c.req.header("x-request-id")?.slice(0, 64) || randomUUID();
    c.set("requestId", rid);
    c.header("x-request-id", rid);
    const t0 = Date.now();
    await next();
    if (c.req.path.startsWith("/api/") && c.req.method !== "GET") {
      // Path only (no query strings, bodies or headers) so credentials never reach logs.
      log("info", "http", { request_id: rid, method: c.req.method, path: c.req.path, status: c.res.status, ms: Date.now() - t0 });
    }
  });
  app.onError((err, c) => {
    if (err instanceof HttpError) {
      const { close_run, on_close, ...extra } = (err.extra ?? {}) as Record<string, unknown>;
      return c.json({ ok: false, error: err.code, message: err.message, ...extra }, err.status as 400);
    }
    log("error", "unhandled", { request_id: c.get("requestId"), path: c.req.path, error: (err as Error).message });
    return c.json({ ok: false, error: "internal", message: "Something went wrong on the server" }, 500);
  });

  app.get("/api/health", (c) => c.json({ ok: true, bot_mode: cfg.botMode }));
  app.route("/auth", authRoutes(ctx));
  app.route("/api", sessionRoutes(ctx));
  app.route("/api/customer", customerRoutes(ctx));
  app.route("/api/ops", opsRoutes(ctx));
  app.route("/api/bot", botRoutes(ctx));
  app.route("/api/integrations", integrationRoutes(ctx));
  app.route("/cad-sim/api", cadSimRoutes(ctx));
  if (cfg.botMode === "fixture") app.route("/fixture-bot", fixtureBotRoutes(ctx));

  const clientDir = resolve("dist/client");
  if (existsSync(clientDir)) {
    app.use("/assets/*", serveStatic({ root: "./dist/client" }));
    app.get("/favicon.svg", serveStatic({ path: "./dist/client/favicon.svg" }));
    const index = () => readFileSync(join(clientDir, "index.html"), "utf8");
    app.get("*", (c) => (c.req.path.startsWith("/api/") ? c.json({ error: "not_found" }, 404) : c.html(index())));
  }

  // Background worker: webhook outbox, CAD outbox, telemetry replay.
  let running = false;
  let timer: NodeJS.Timeout | undefined;
  let stopped = false;
  const tick = async () => {
    if (running || stopped) return;
    running = true;
    try {
      await deliverDueRuns(ctx);
      await syncDueCad(ctx);
      tickTelemetry(ctx);
    } catch (e) {
      log("error", "worker.tick_failed", { error: (e as Error).message });
    } finally {
      running = false;
    }
  };
  wake = () => setImmediate(tick);
  const startWorker = () => {
    timer = setInterval(tick, cfg.workerIntervalMs);
  };
  const stop = () => {
    stopped = true;
    if (timer) clearInterval(timer);
  };
  return { app, ctx, startWorker, stop };
}
