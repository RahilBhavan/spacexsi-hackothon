import { Hono } from "hono";
import type { Ctx } from "../context.ts";
import { nextCounter } from "../db.ts";
import { HttpError, log, newId, nowIso, parseJson, safeEqual } from "../util.ts";
import { signCadEvent } from "../domain/cad.ts";
import { requireRole, type Env } from "../auth.ts";

/**
 * Simulated external CAD. Own SQLite file, own incident IDs, own credentials.
 * Outbound from the app: idempotent upsert keyed by app incident ID with revision numbers.
 * Inbound to the app: HMAC-signed status events.
 */
export function cadSimRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  const db = ctx.cadDb;
  const ev = (cadId: string | null, direction: "inbound" | "outbound", type: string, detail: unknown, delivered = 1) =>
    db.run("INSERT INTO cad_events (cad_id, direction, type, detail, delivered, created_at) VALUES (?,?,?,?,?,?)", cadId, direction, type, JSON.stringify(detail), delivered, nowIso());
  const flag = (k: string) => db.get("SELECT value FROM cad_flags WHERE key = ?", k)?.value === "1";

  // App → CAD upsert (machine credential)
  app.post("/incidents/upsert", async (c) => {
    const key = c.req.header("x-cad-key") ?? "";
    if (!safeEqual(key, ctx.cfg.cadSimApiKey)) throw new HttpError(401, "bad_cad_key", "CAD API key required");
    const body = await c.req.json<{ app_incident_id: string; app_ref: string; revision: number; nature: string; location: string; unit: string | null; status: string }>();
    if (flag("drop_next_upsert")) {
      db.run("DELETE FROM cad_flags WHERE key = 'drop_next_upsert'");
      ev(null, "inbound", "upsert_dropped", { app_ref: body.app_ref, revision: body.revision, reason: "Simulated CAD outage" }, 0);
      return c.json({ error: "simulated_outage" }, 503);
    }
    const result = db.tx(() => {
      const existing = db.get("SELECT * FROM cad_incidents WHERE app_incident_id = ?", body.app_incident_id);
      const t = nowIso();
      if (!existing) {
        const cadId = `CAD-26-${String(4100 + nextCounter(db, "CAD", "cad_counters"))}`;
        db.run("INSERT INTO cad_incidents VALUES (?,?,?,?,?,?,?,?,?,?)", cadId, body.app_incident_id, body.app_ref, body.revision, body.nature, body.location, body.unit, body.status, t, t);
        ev(cadId, "inbound", "created", body);
        return db.get("SELECT * FROM cad_incidents WHERE cad_id = ?", cadId)!;
      }
      if (body.revision < existing.revision) {
        ev(existing.cad_id, "inbound", "stale_update_ignored", { got: body.revision, have: existing.revision });
        return existing;
      }
      const changed = body.revision !== existing.revision || body.status !== existing.status || body.location !== existing.location || body.unit !== existing.unit;
      if (changed) {
        // Status moves forward only (a CAD-originated on-scene is not undone by an older app status).
        const order = ["reported", "needs_review", "assigned", "en_route", "on_scene", "cleared"];
        const status = order.indexOf(body.status) >= order.indexOf(existing.status) ? body.status : existing.status;
        db.run("UPDATE cad_incidents SET revision = ?, location = ?, unit = ?, status = ?, updated_at = ? WHERE cad_id = ?", body.revision, body.location, body.unit, status, t, existing.cad_id);
        ev(existing.cad_id, "inbound", "updated", body);
      }
      return db.get("SELECT * FROM cad_incidents WHERE cad_id = ?", existing.cad_id)!;
    });
    return c.json({ cad_id: result.cad_id, revision: result.revision, status: result.status });
  });

  // Console (dispatcher session) — the simulated CAD operator screen
  app.use("/console/*", requireRole(ctx, "dispatcher"));
  app.get("/console/state", (c) => {
    const incidents = db.all("SELECT * FROM cad_incidents ORDER BY created_at DESC");
    const events = db.all("SELECT * FROM cad_events ORDER BY id DESC LIMIT 40").map((e) => ({ ...e, detail: parseJson(e.detail, {}) }));
    return c.json({ incidents, events, flags: { drop_next_upsert: flag("drop_next_upsert") } });
  });
  app.post("/console/flags", async (c) => {
    const { drop_next_upsert } = await c.req.json<{ drop_next_upsert: boolean }>();
    if (drop_next_upsert) db.run("INSERT OR REPLACE INTO cad_flags VALUES ('drop_next_upsert', '1')");
    else db.run("DELETE FROM cad_flags WHERE key = 'drop_next_upsert'");
    return c.json({ drop_next_upsert: !!drop_next_upsert });
  });
  app.post("/console/incidents/:cadId/status", async (c) => {
    const { status } = await c.req.json<{ status: string }>();
    if (status !== "en_route" && status !== "on_scene") throw new HttpError(422, "invalid_status", "Send en_route or on_scene");
    const inc = db.get("SELECT * FROM cad_incidents WHERE cad_id = ?", c.req.param("cadId"));
    if (!inc) throw new HttpError(404, "not_found", "CAD incident not found");
    const event = { event_id: newId("cadevt"), cad_id: inc.cad_id, app_incident_id: inc.app_incident_id, status, occurred_at: nowIso() };
    const raw = JSON.stringify(event);
    const ts = String(Date.now());
    let delivered = 0;
    let response: unknown = null;
    try {
      const res = await fetch(`${ctx.cfg.internalBaseUrl}/api/integrations/cad/events`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-cad-timestamp": ts, "x-cad-signature": signCadEvent(ctx.cfg.cadInboundSecret, ts, raw) },
        body: raw,
        signal: AbortSignal.timeout(8000),
      });
      response = await res.json().catch(() => null);
      delivered = res.ok ? 1 : 0;
    } catch (e) {
      log("warn", "cadsim.outbound_failed", { cad_id: inc.cad_id, error: (e as Error).message });
    }
    db.tx(() => {
      const order = ["reported", "needs_review", "assigned", "en_route", "on_scene", "cleared"];
      if (delivered && order.indexOf(status) > order.indexOf(inc.status)) db.run("UPDATE cad_incidents SET status = ?, updated_at = ? WHERE cad_id = ?", status, nowIso(), inc.cad_id);
      ev(inc.cad_id, "outbound", "status_sent", { status, response }, delivered);
    });
    return c.json({ delivered: !!delivered, response });
  });
  return app;
}
