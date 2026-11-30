import { serve } from "@hono/node-server";
import { loadConfig } from "./config.ts";
import { createApp } from "./app.ts";
import { log } from "./util.ts";

const cfg = loadConfig();
const { app, startWorker } = createApp(cfg);
serve({ fetch: app.fetch, port: cfg.port, hostname: process.env.HOST ?? "0.0.0.0" }, (info) => {
  startWorker();
  log("info", "server.started", { port: info.port, bot_mode: cfg.botMode, public_base_url: cfg.publicBaseUrl });
  if (cfg.botMode === "grok" && (!cfg.booking.url || !cfg.response.url)) {
    log("warn", "grok.webhooks_missing", { hint: "Set GROK_BOOKING_WEBHOOK_URL/KEY and GROK_RESPONSE_WEBHOOK_URL/KEY. Runs will fail with a retry state until set." });
  }
});
