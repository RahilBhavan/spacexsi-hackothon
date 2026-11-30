import type { Ctx } from "../context.ts";
import type { Row } from "../db.ts";
import { HttpError, hmac, log, nowIso, safeEqual } from "../util.ts";
import { addTimeline, applyUnitStatus, type UnitStatus } from "./incidents.ts";

const inFlight = new Set<string>();

/** Outbox worker: push desired incident state to the CAD simulator with an idempotent upsert. */
export async function syncDueCad(ctx: Ctx) {
  const due = ctx.db.all("SELECT * FROM cad_sync WHERE state = 'pending' AND next_attempt_at <= ? LIMIT 5", nowIso());
  await Promise.all(due.map((row) => (inFlight.has(row.incident_id) ? null : pushOne(ctx, row))));
}

async function pushOne(ctx: Ctx, row: Row) {
  inFlight.add(row.incident_id);
  try {
    const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ?", row.incident_id)!;
    const feat = inc.location_feature_id ? ctx.db.get("SELECT label FROM site_features WHERE id = ?", inc.location_feature_id) : null;
    const site = ctx.db.get("SELECT name FROM sites WHERE id = ?", inc.site_id);
    const unit = inc.assigned_unit_id ? ctx.db.get("SELECT name FROM apparatus WHERE id = ?", inc.assigned_unit_id) : null;
    const payload = {
      app_incident_id: inc.id,
      app_ref: inc.ref,
      revision: row.desired_revision,
      nature: inc.nature,
      location: `${site?.name} · ${feat?.label ?? "unknown"}`,
      unit: unit?.name ?? null,
      status: row.desired_status,
    };
    const t = nowIso();
    ctx.db.run("UPDATE cad_sync SET attempts = attempts + 1, last_attempt_at = ? WHERE incident_id = ?", t, row.incident_id);
    let res: Response;
    try {
      res = await fetch(`${ctx.cfg.cadSimBaseUrl}/incidents/upsert`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-cad-key": ctx.cfg.cadSimApiKey },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(8000),
      });
    } catch (e) {
      return markFailed(ctx, row, `CAD simulator unreachable: ${(e as Error).message}`);
    }
    if (!res.ok) return markFailed(ctx, row, `CAD simulator returned HTTP ${res.status}`);
    const body = (await res.json()) as { cad_id: string; revision: number; status: string };
    ctx.db.tx(() => {
      const current = ctx.db.get("SELECT * FROM cad_sync WHERE incident_id = ?", row.incident_id)!;
      const caughtUp = current.desired_revision === payload.revision && current.desired_status === payload.status;
      const firstLink = !current.external_id;
      ctx.db.run(
        "UPDATE cad_sync SET external_id = ?, synced_revision = ?, synced_status = ?, state = ?, last_error = NULL, synced_at = ? WHERE incident_id = ?",
        body.cad_id, body.revision, body.status, caughtUp ? "synced" : "pending", nowIso(), row.incident_id,
      );
      addTimeline(ctx, row.incident_id, "cad", `${firstLink ? "CAD record created" : "CAD updated"} · ${body.cad_id} rev ${body.revision} · ${body.status.replace("_", " ")}`, "CAD simulator", { cad_id: body.cad_id });
    });
    log("info", "cad.synced", { incident_id: row.incident_id, cad_id: body.cad_id, revision: body.revision });
  } finally {
    inFlight.delete(row.incident_id);
  }
}

function markFailed(ctx: Ctx, row: Row, error: string) {
  ctx.db.tx(() => {
    ctx.db.run("UPDATE cad_sync SET state = 'failed', last_error = ? WHERE incident_id = ?", error, row.incident_id);
    addTimeline(ctx, row.incident_id, "cad", `CAD sync failed · brief kept · ${error}`, "CAD sync", {});
  });
  log("warn", "cad.sync_failed", { incident_id: row.incident_id, error });
}

export function retryCadSync(ctx: Ctx, incidentId: string) {
  const row = ctx.db.get("SELECT * FROM cad_sync WHERE incident_id = ?", incidentId);
  if (!row) throw new HttpError(404, "no_cad_record", "Nothing to sync yet");
  if (row.state === "synced") throw new HttpError(409, "already_synced", "CAD is already up to date");
  ctx.db.run("UPDATE cad_sync SET state = 'pending', next_attempt_at = ? WHERE incident_id = ?", nowIso(), incidentId);
  ctx.kick();
  return { state: "pending" };
}

export function signCadEvent(secret: string, timestamp: string, body: string) {
  return hmac(secret, `${timestamp}.${body}`);
}

/** Authenticated inbound status from the CAD simulator. Signed with CAD_INBOUND_SECRET, replay window 5 minutes. */
export function handleCadInbound(ctx: Ctx, rawBody: string, timestamp: string | undefined, signature: string | undefined) {
  if (!timestamp || !signature) throw new HttpError(401, "unsigned", "Missing CAD signature");
  if (Math.abs(Date.now() - Number(timestamp)) > 5 * 60 * 1000) throw new HttpError(401, "expired_signature", "CAD event timestamp outside replay window");
  if (!safeEqual(signature, signCadEvent(ctx.cfg.cadInboundSecret, timestamp, rawBody))) throw new HttpError(401, "bad_signature", "CAD signature mismatch");
  const evt = JSON.parse(rawBody) as { event_id: string; cad_id: string; app_incident_id: string; status: string };
  const link = ctx.db.get("SELECT * FROM cad_sync WHERE incident_id = ? AND external_id = ?", evt.app_incident_id, evt.cad_id);
  if (!link) throw new HttpError(404, "unknown_cad_link", "No incident linked to this CAD record");
  const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ?", evt.app_incident_id)!;
  if (evt.status !== "en_route" && evt.status !== "on_scene") throw new HttpError(422, "unsupported_status", "Only en_route and on_scene are accepted from CAD");
  try {
    const r = applyUnitStatus(ctx, inc.id, inc.assigned_unit_id, evt.status as UnitStatus, "cad", "CAD simulator", evt.event_id);
    return { applied: !r.duplicate, status: r.status };
  } catch (e) {
    if (e instanceof HttpError && e.code === "invalid_transition") {
      ctx.db.tx(() => addTimeline(ctx, inc.id, "cad", `CAD status ${evt.status.replace("_", " ")} ignored · ${e.message}`, "CAD simulator", {}));
      return { applied: false, reason: e.message };
    }
    throw e;
  }
}
