import type { Ctx } from "../context.ts";
import { nextCounter, type Row } from "../db.ts";
import { HttpError, newId, nowIso, overlaps, parseJson } from "../util.ts";
import { addRunEvent, closeRun, createRun, runSummary } from "./runs.ts";

export interface CoverageInput {
  site_id: string;
  service_id: string;
  starts_at: string;
  ends_at: string;
  access_notes?: string;
  client_key: string;
}

export function createCoverageRequest(ctx: Ctx, user: Row, input: CoverageInput, requestLogId: string) {
  const site = ctx.db.get("SELECT * FROM sites WHERE id = ? AND customer_id = ?", input.site_id ?? "", user.customer_id);
  if (!site) throw new HttpError(422, "invalid_site", "Choose one of your sites");
  const service = ctx.db.get("SELECT * FROM services WHERE id = ?", input.service_id ?? "");
  if (!service) throw new HttpError(422, "invalid_service", "Choose a service");
  const start = Date.parse(input.starts_at);
  const end = Date.parse(input.ends_at);
  if (!Number.isFinite(start) || !Number.isFinite(end)) throw new HttpError(422, "invalid_window", "Enter a start and end time");
  const hours = (end - start) / 3600000;
  if (hours <= 0) throw new HttpError(422, "invalid_window", "End must be after start");
  if (hours < service.min_hours || hours > service.max_hours)
    throw new HttpError(422, "invalid_window", `${service.name} runs ${service.min_hours}–${service.max_hours} hours; this window is ${hours.toFixed(1)} hours`);
  if (end < Date.now()) throw new HttpError(422, "invalid_window", "This window has already ended");
  const clientKey = String(input.client_key ?? "").slice(0, 100);
  if (!clientKey) throw new HttpError(400, "client_key_required", "Missing client_key");
  const notes = String(input.access_notes ?? "").slice(0, 600);

  return ctx.db.tx(() => {
    // Duplicate submission (double click, network retry) returns the original request and run.
    const existing = ctx.db.get("SELECT id FROM coverage_requests WHERE customer_id = ? AND client_key = ?", user.customer_id, clientKey);
    if (existing) return { id: existing.id as string, duplicate: true };
    const id = newId("req");
    const ref = `COV-${String(1000 + nextCounter(ctx.db, "COV"))}`;
    const t = nowIso();
    ctx.db.run(
      `INSERT INTO coverage_requests (id, ref, customer_id, site_id, service_id, starts_at, ends_at, access_notes, status, client_key, created_by, created_at, updated_at)
       VALUES (?,?,?,?,?,?,?,?, 'pending', ?, ?, ?, ?)`,
      id, ref, user.customer_id, site.id, service.id, new Date(start).toISOString(), new Date(end).toISOString(), notes, clientKey, user.id, t, t,
    );
    createRun(ctx, { kind: "booking", subjectId: id, customerId: user.customer_id, requestLogId });
    ctx.kick();
    return { id, duplicate: false };
  });
}

function reservationsFor(ctx: Ctx, column: "crew_id" | "apparatus_id", id: string) {
  return ctx.db.all(`SELECT r.*, c.ref FROM reservations r JOIN coverage_requests c ON c.id = r.request_id WHERE r.${column} = ?`, id);
}

function freePairs(ctx: Ctx, service: Row, startsAt: string, endsAt: string) {
  const crews = ctx.db.all("SELECT * FROM crews ORDER BY id").filter((c) => parseJson<string[]>(c.certs, []).includes(service.crew_cert));
  const apparatus = ctx.db.all("SELECT * FROM apparatus WHERE bookable = 1 AND kind = ? ORDER BY id", service.apparatus_kind);
  const busy = (rows: Row[]) => rows.filter((r) => overlaps(r.starts_at, r.ends_at, startsAt, endsAt));
  const crewInfo = crews.map((c) => ({ c, conflicts: busy(reservationsFor(ctx, "crew_id", c.id)) }));
  const appInfo = apparatus.map((a) => ({ a, conflicts: busy(reservationsFor(ctx, "apparatus_id", a.id)) }));
  const pairs: Array<{ crew_id: string; apparatus_id: string }> = [];
  for (const ci of crewInfo) for (const ai of appInfo) if (!ci.conflicts.length && !ai.conflicts.length && ai.a.status !== "out_of_service") pairs.push({ crew_id: ci.c.id, apparatus_id: ai.a.id });
  return { crewInfo, appInfo, pairs };
}

export function bookingContext(ctx: Ctx, run: Row) {
  const req = ctx.db.get("SELECT * FROM coverage_requests WHERE id = ?", run.subject_id)!;
  const site = ctx.db.get("SELECT id, name, address, hazards FROM sites WHERE id = ?", req.site_id)!;
  const service = ctx.db.get("SELECT * FROM services WHERE id = ?", req.service_id)!;
  const { crewInfo, appInfo, pairs } = freePairs(ctx, service, req.starts_at, req.ends_at);

  // Alternatives when nothing fits: other services in the same window, then the same service after the earliest conflict ends.
  const alternatives: Array<Record<string, unknown>> = [];
  if (!pairs.length) {
    for (const other of ctx.db.all("SELECT * FROM services WHERE id != ?", service.id)) {
      const alt = freePairs(ctx, other, req.starts_at, req.ends_at).pairs[0];
      if (alt) alternatives.push({ kind: "other_service", service_id: other.id, service_name: other.name, starts_at: req.starts_at, ends_at: req.ends_at, ...alt });
    }
    const conflictEnds = [...crewInfo, ...appInfo].flatMap((x) => x.conflicts.map((r: Row) => r.ends_at)).sort();
    const durationMs = Date.parse(req.ends_at) - Date.parse(req.starts_at);
    for (const endIso of conflictEnds) {
      const s = endIso;
      const e = new Date(Date.parse(endIso) + durationMs).toISOString();
      const alt = freePairs(ctx, service, s, e).pairs[0];
      if (alt) {
        alternatives.push({ kind: "later_window", service_id: service.id, service_name: service.name, starts_at: s, ends_at: e, ...alt });
        break;
      }
    }
  }

  return {
    simulation: true,
    run: { id: run.id, kind: run.kind, status: run.status },
    request: { id: req.id, ref: req.ref, status: req.status, starts_at: req.starts_at, ends_at: req.ends_at, access_notes: req.access_notes, site, service: { id: service.id, name: service.name } },
    service_rules: {
      crew_must_hold_cert: service.crew_cert,
      apparatus_kind: service.apparatus_kind,
      window_hours: { min: service.min_hours, max: service.max_hours },
      note: "One crew and one apparatus are reserved for the entire window. Resources cannot overlap another reservation.",
    },
    eligible_resources: {
      crews: crewInfo.map(({ c, conflicts }) => ({ id: c.id, name: c.name, lead: c.lead, certs: parseJson(c.certs, []), free_for_window: !conflicts.length, conflicts: conflicts.map((r: Row) => ({ ref: r.ref, starts_at: r.starts_at, ends_at: r.ends_at })) })),
      apparatus: appInfo.map(({ a, conflicts }) => ({ id: a.id, name: a.name, kind: a.kind, free_for_window: !conflicts.length, conflicts: conflicts.map((r: Row) => ({ ref: r.ref, starts_at: r.starts_at, ends_at: r.ends_at })) })),
    },
    candidates: pairs,
    alternatives,
    decision_schema: {
      confirm: { idempotency_key: "string", outcome: "confirm", crew_id: "string", apparatus_id: "string", rationale: "string" },
      needs_review: { idempotency_key: "string", outcome: "needs_review", reason: "string", alternative: "object from alternatives or null" },
    },
  };
}

export function commitBookingDecision(ctx: Ctx, run: Row, body: Record<string, any>) {
  const req = ctx.db.get("SELECT * FROM coverage_requests WHERE id = ?", run.subject_id)!;
  if (req.status !== "pending") throw new HttpError(409, "request_not_pending", `Request is ${req.status}`);
  const service = ctx.db.get("SELECT * FROM services WHERE id = ?", req.service_id)!;
  const t = nowIso();
  if (body.outcome === "needs_review") {
    const reason = String(body.reason ?? "").slice(0, 600) || "Bot could not staff this window";
    const alt = body.alternative && typeof body.alternative === "object" ? body.alternative : null;
    ctx.db.run("UPDATE coverage_requests SET status = 'needs_review', exception_reason = ?, alternative = ?, updated_at = ? WHERE id = ?", reason, alt ? JSON.stringify(alt) : null, t, req.id);
    closeRun(ctx, run.id, "needs_review", { reason, alternative: alt });
    return { request_status: "needs_review", request_ref: req.ref };
  }
  if (body.outcome !== "confirm") throw new HttpError(422, "invalid_outcome", "outcome must be confirm or needs_review");
  const crew = ctx.db.get("SELECT * FROM crews WHERE id = ?", String(body.crew_id ?? ""));
  const app = ctx.db.get("SELECT * FROM apparatus WHERE id = ?", String(body.apparatus_id ?? ""));
  if (!crew || !app) throw new HttpError(422, "unknown_resource", "crew_id and apparatus_id must come from context");
  if (!parseJson<string[]>(crew.certs, []).includes(service.crew_cert)) throw new HttpError(422, "crew_not_qualified", `${crew.name} lacks ${service.crew_cert}`);
  if (!app.bookable || app.kind !== service.apparatus_kind) throw new HttpError(422, "apparatus_not_eligible", `${app.name} cannot staff ${service.name}`);
  // Capacity check and reservation in the same serialized transaction.
  const conflicts = ctx.db.all(
    `SELECT r.*, c.ref FROM reservations r JOIN coverage_requests c ON c.id = r.request_id
     WHERE (r.crew_id = ? OR r.apparatus_id = ?) AND r.starts_at < ? AND r.ends_at > ?`,
    crew.id, app.id, req.ends_at, req.starts_at,
  );
  if (conflicts.length) {
    throw new HttpError(409, "resource_conflict", "Crew or apparatus is already reserved in this window. Refresh context and decide again.", {
      conflicts: conflicts.map((r) => ({ ref: r.ref, crew_id: r.crew_id, apparatus_id: r.apparatus_id, starts_at: r.starts_at, ends_at: r.ends_at })),
    });
  }
  ctx.db.run("INSERT INTO reservations VALUES (?,?,?,?,?,?,?,?)", newId("res"), req.id, run.id, crew.id, app.id, req.starts_at, req.ends_at, t);
  const rationale = String(body.rationale ?? "").slice(0, 800) || `${crew.name} and ${app.name} are free for the full window.`;
  ctx.db.run("UPDATE coverage_requests SET status = 'confirmed', rationale = ?, exception_reason = NULL, alternative = NULL, updated_at = ? WHERE id = ?", rationale, t, req.id);
  closeRun(ctx, run.id, "succeeded", { crew_id: crew.id, apparatus_id: app.id, rationale });
  addRunEvent(ctx, run.id, "committed", { reservation: `${crew.name} + ${app.name}` });
  return { request_status: "confirmed", request_ref: req.ref, crew: crew.name, apparatus: app.name, starts_at: req.starts_at, ends_at: req.ends_at };
}

export function coverageView(ctx: Ctx, req: Row) {
  const site = ctx.db.get("SELECT id, name, address FROM sites WHERE id = ?", req.site_id);
  const service = ctx.db.get("SELECT id, name FROM services WHERE id = ?", req.service_id);
  const res = ctx.db.get(
    `SELECT r.*, cr.name crew_name, cr.lead crew_lead, a.name apparatus_name FROM reservations r
     JOIN crews cr ON cr.id = r.crew_id JOIN apparatus a ON a.id = r.apparatus_id WHERE r.request_id = ?`,
    req.id,
  );
  const run = ctx.db.get("SELECT * FROM workflow_runs WHERE kind = 'booking' AND subject_id = ? ORDER BY created_at DESC LIMIT 1", req.id);
  return {
    id: req.id,
    ref: req.ref,
    status: req.status,
    starts_at: req.starts_at,
    ends_at: req.ends_at,
    access_notes: req.access_notes,
    rationale: req.rationale,
    exception_reason: req.exception_reason,
    alternative: parseJson(req.alternative, null),
    created_at: req.created_at,
    site,
    service,
    reservation: res ? { crew: res.crew_name, crew_lead: res.crew_lead, apparatus: res.apparatus_name, starts_at: res.starts_at, ends_at: res.ends_at } : null,
    run: runSummary(ctx, run),
  };
}
