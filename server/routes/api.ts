import { Hono } from "hono";
import type { Ctx } from "../context.ts";
import { demoLink, endSession, requireRole, sessionUser, startSession, verifyDemoLink, type Env } from "../auth.ts";
import { HttpError, nowIso, parseJson } from "../util.ts";
import { bookingContext, commitBookingDecision, coverageView, createCoverageRequest } from "../domain/booking.ts";
import {
  acknowledge, addTimeline, applyUnitStatus, commitResponseDecision, createCorrection, createIncident,
  customerIncidentView, opsIncidentView, responseContext,
} from "../domain/incidents.ts";
import { applyDecision, authenticateRun, createRun, getRun, isOverdue, retryRun, runSummary, addRunEvent } from "../domain/runs.ts";
import { controlReplay, fleetView, uploadSamples } from "../domain/telemetry.ts";
import { handleCadInbound, retryCadSync } from "../domain/cad.ts";
import { GEO, overnightWindow, resetAppData } from "../seed.ts";

const HOME: Record<string, string> = { site_manager: "/customer", dispatcher: "/ops", crew: "/crew" };

export function authRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  app.get("/demo", (c) => {
    const user = verifyDemoLink(ctx, c.req.query("u") ?? "", c.req.query("exp") ?? "", c.req.query("sig") ?? "");
    if (!user) return c.text("This sign-in link is invalid or expired.", 401);
    startSession(ctx, c, user);
    return c.redirect(HOME[user.role]);
  });
  app.post("/logout", (c) => {
    endSession(c);
    return c.json({ ok: true });
  });
  return app;
}

function siteBundle(ctx: Ctx, siteId: string) {
  const site = ctx.db.get("SELECT id, name, address, hazards, lat, lng FROM sites WHERE id = ?", siteId);
  const features = ctx.db.all("SELECT id, kind, label, notes, lat, lng FROM site_features WHERE site_id = ? ORDER BY kind, label", siteId);
  return { ...site, features };
}

export function sessionRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  app.get("/session", (c) => {
    const user = sessionUser(ctx, c);
    return c.json({ user: user ? { id: user.id, name: user.name, title: user.title, role: user.role, unit_id: user.unit_id, home: HOME[user.role] } : null });
  });
  app.get("/demo/links", (c) => {
    if (!ctx.cfg.demoLinks) throw new HttpError(404, "disabled", "Demo links are disabled");
    const users = ctx.db.all("SELECT id, name, title, role FROM users ORDER BY CASE role WHEN 'site_manager' THEN 1 WHEN 'dispatcher' THEN 2 ELSE 3 END, id");
    return c.json({ links: users.map((u) => ({ ...u, href: demoLink(ctx, u.id) })), bot_mode: ctx.cfg.botMode });
  });
  return app;
}

export function customerRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  app.use("*", requireRole(ctx, "site_manager"));
  app.get("/me", (c) => {
    const user = c.get("user");
    const customer = ctx.db.get("SELECT * FROM customers WHERE id = ?", user.customer_id);
    const sites = ctx.db.all("SELECT id FROM sites WHERE customer_id = ?", user.customer_id).map((s) => siteBundle(ctx, s.id));
    const services = ctx.db.all("SELECT * FROM services ORDER BY id DESC");
    return c.json({ user: { id: user.id, name: user.name, title: user.title }, customer, sites, services, default_window: overnightWindow(), bot_mode: ctx.cfg.botMode, geo: GEO });
  });
  app.get("/overview", (c) => {
    const user = c.get("user");
    const requests = ctx.db.all("SELECT * FROM coverage_requests WHERE customer_id = ? ORDER BY created_at DESC", user.customer_id).map((r) => coverageView(ctx, r));
    const incidents = ctx.db.all("SELECT * FROM incidents WHERE customer_id = ? ORDER BY created_at DESC", user.customer_id).map((i) => customerIncidentView(ctx, i));
    return c.json({ requests, incidents, server_time: nowIso() });
  });
  app.post("/coverage-requests", async (c) => {
    const r = createCoverageRequest(ctx, c.get("user"), await c.req.json(), c.get("requestId"));
    return c.json(r, r.duplicate ? 200 : 201);
  });
  app.post("/coverage-requests/:id/retry", (c) => {
    const user = c.get("user");
    const req = ctx.db.get("SELECT id FROM coverage_requests WHERE id = ? AND customer_id = ?", c.req.param("id"), user.customer_id);
    if (!req) throw new HttpError(404, "not_found", "Request not found");
    const run = ctx.db.get("SELECT * FROM workflow_runs WHERE kind = 'booking' AND subject_id = ? ORDER BY created_at DESC LIMIT 1", req.id);
    if (!run) throw new HttpError(404, "not_found", "No automation run for this request");
    return c.json(runSummary(ctx, retryRun(ctx, run.id, user.name)));
  });
  app.post("/incidents", async (c) => {
    const r = createIncident(ctx, c.get("user"), await c.req.json(), c.get("requestId"));
    return c.json(r, r.duplicate ? 200 : 201);
  });
  app.post("/incidents/:id/corrections", async (c) => {
    const r = createCorrection(ctx, c.get("user"), c.req.param("id"), await c.req.json(), c.get("requestId"));
    return c.json(r, r.duplicate ? 200 : 201);
  });
  app.post("/incidents/:id/retry", (c) => {
    const user = c.get("user");
    const inc = ctx.db.get("SELECT id FROM incidents WHERE id = ? AND customer_id = ?", c.req.param("id"), user.customer_id);
    if (!inc) throw new HttpError(404, "not_found", "Incident not found");
    const run = ctx.db.get("SELECT * FROM workflow_runs WHERE kind = 'response' AND subject_id = ? ORDER BY created_at DESC LIMIT 1", inc.id);
    if (!run) throw new HttpError(404, "not_found", "No automation run");
    return c.json(runSummary(ctx, retryRun(ctx, run.id, user.name)));
  });
  return app;
}

function shiftsView(ctx: Ctx) {
  return ctx.db
    .all(
      `SELECT r.*, c.ref, c.status, c.access_notes, s.name site_name, sv.name service_name, cr.name crew_name, cr.lead crew_lead, a.name apparatus_name, cu.name customer_name
       FROM reservations r JOIN coverage_requests c ON c.id = r.request_id JOIN sites s ON s.id = c.site_id JOIN services sv ON sv.id = c.service_id
       JOIN crews cr ON cr.id = r.crew_id JOIN apparatus a ON a.id = r.apparatus_id JOIN customers cu ON cu.id = c.customer_id
       WHERE r.ends_at > ? ORDER BY r.starts_at`,
      nowIso(),
    )
    .map((r) => ({ id: r.id, ref: r.ref, site: r.site_name, customer: r.customer_name, service: r.service_name, crew: r.crew_name, crew_lead: r.crew_lead, apparatus: r.apparatus_name, starts_at: r.starts_at, ends_at: r.ends_at, access_notes: r.access_notes }));
}

export function opsRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  const dispatcher = requireRole(ctx, "dispatcher");
  const anyOps = requireRole(ctx, "dispatcher", "crew");

  app.get("/board", dispatcher, (c) => {
    const incidents = ctx.db.all("SELECT * FROM incidents ORDER BY created_at DESC").map((i) => opsIncidentView(ctx, i, { full: false }));
    const runs = ctx.db.all("SELECT * FROM workflow_runs WHERE bot != 'seed' ORDER BY created_at DESC LIMIT 16").map((r) => {
      const subject = r.kind === "booking" ? ctx.db.get("SELECT ref FROM coverage_requests WHERE id = ?", r.subject_id) : ctx.db.get("SELECT ref FROM incidents WHERE id = ?", r.subject_id);
      return { ...runSummary(ctx, r), subject_ref: subject?.ref };
    });
    const requests = ctx.db.all("SELECT * FROM coverage_requests WHERE status != 'confirmed' AND customer_id IS NOT NULL ORDER BY created_at DESC LIMIT 20").map((r) => {
      const v = coverageView(ctx, r);
      return { id: v.id, ref: v.ref, status: v.status, site: v.site?.name, service: v.service?.name, starts_at: v.starts_at, ends_at: v.ends_at, exception_reason: v.exception_reason, alternative: v.alternative, run: v.run };
    });
    const review = [
      ...requests
        .filter((r) => r.status === "needs_review" && !ctx.db.get("SELECT 1 FROM coverage_requests WHERE client_key = ?", `alt-${r.id}`))
        .map((r) => ({ kind: "booking", ref: r.ref, reason: r.exception_reason, alternative: r.alternative })),
      ...incidents.filter((i) => i.status === "needs_review" || i.review_reason).map((i) => ({ kind: "incident", ref: i.ref, id: i.id, reason: i.review_reason })),
    ];
    const flags = Object.fromEntries(ctx.db.all("SELECT key, value FROM sim_flags").map((f) => [f.key, f.value === "1"]));
    return c.json({ shifts: shiftsView(ctx), incidents, runs, requests, review, units: fleetView(ctx), flags, bot_mode: ctx.cfg.botMode, overdue_seconds: ctx.cfg.runOverdueSeconds, server_time: nowIso() });
  });

  app.get("/fleet", anyOps, (c) => {
    const site = siteBundle(ctx, "site_northgate");
    return c.json({ units: fleetView(ctx), site, geo: GEO, stale_seconds: ctx.cfg.telemetryStaleSeconds, server_time: nowIso() });
  });

  app.get("/incidents/:id", anyOps, (c) => {
    const user = c.get("user");
    const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ?", c.req.param("id"));
    if (!inc || (user.role === "crew" && inc.assigned_unit_id !== user.unit_id)) throw new HttpError(404, "not_found", "Incident not found");
    return c.json(opsIncidentView(ctx, inc, { full: true }));
  });

  app.post("/runs/:id/retry", dispatcher, (c) => c.json(runSummary(ctx, retryRun(ctx, c.req.param("id"), c.get("user").name))));

  /** Simulation: re-deliver the last decision for a run with its original idempotency key. */
  app.post("/runs/:id/replay-callback", dispatcher, (c) => {
    const run = getRun(ctx, c.req.param("id"));
    if (!run) throw new HttpError(404, "not_found", "Run not found");
    const last = ctx.db.get("SELECT * FROM decisions WHERE run_id = ? ORDER BY created_at DESC LIMIT 1", run.id);
    if (!last) throw new HttpError(409, "no_decision", "This run has no callback to replay yet");
    const commit = run.kind === "booking" ? (r: any) => commitBookingDecision(ctx, r, parseJson(last.body, {})) : (r: any) => commitResponseDecision(ctx, r, parseJson(last.body, {}));
    const result = applyDecision(ctx, run.id, last.idempotency_key, parseJson(last.body, {}), commit);
    return c.json({ simulation: true, http_status: result.status, result: result.body });
  });

  /** Simulation: deliver an older run's decision late, under a new idempotency key. Must not overwrite a newer brief. */
  app.post("/incidents/:id/simulate-delayed-callback", dispatcher, (c) => {
    const runs = ctx.db.all("SELECT * FROM workflow_runs WHERE kind = 'response' AND subject_id = ? ORDER BY created_at", c.req.param("id"));
    const older = runs.filter((r) => ctx.db.get("SELECT 1 FROM decisions WHERE run_id = ?", r.id));
    if (older.length < 1) throw new HttpError(409, "no_decision", "No earlier decision to replay");
    const run = older[0];
    const last = ctx.db.get("SELECT * FROM decisions WHERE run_id = ? ORDER BY created_at LIMIT 1", run.id)!;
    const body = { ...parseJson<Record<string, unknown>>(last.body, {}), idempotency_key: `${run.id}:delayed-${Date.now()}` };
    const result = applyDecision(ctx, run.id, String(body.idempotency_key), body, (r) => commitResponseDecision(ctx, r, body));
    return c.json({ simulation: true, run_id: run.id, http_status: result.status, result: result.body });
  });

  /** Dispatcher resolves a review item. An unassigned incident goes back to the dispatch routine as a new run. */
  app.post("/incidents/:id/review/resolve", dispatcher, (c) => {
    const user = c.get("user");
    const result = ctx.db.tx(() => {
      const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ?", c.req.param("id"));
      if (!inc) throw new HttpError(404, "not_found", "Incident not found");
      if (!inc.review_reason && inc.status !== "needs_review") throw new HttpError(409, "no_review", "Nothing to review");
      if (ctx.db.get("SELECT 1 FROM workflow_runs WHERE kind = 'response' AND subject_id = ? AND status IN ('queued','accepted')", inc.id))
        throw new HttpError(409, "run_open", "An automation run is still open for this incident");
      const t = nowIso();
      let rerun = false;
      if (inc.status === "needs_review" && !inc.assigned_unit_id) {
        ctx.db.run("UPDATE incidents SET status = 'reported', review_reason = NULL, updated_at = ? WHERE id = ?", t, inc.id);
        const sr = ctx.db.get("SELECT id FROM source_reports WHERE incident_id = ? ORDER BY created_at DESC LIMIT 1", inc.id);
        createRun(ctx, { kind: "response", subjectId: inc.id, customerId: inc.customer_id, sourceReportId: sr?.id, baseRevision: inc.current_revision, requestLogId: c.get("requestId") });
        rerun = true;
      } else {
        ctx.db.run("UPDATE incidents SET review_reason = NULL, updated_at = ? WHERE id = ?", t, inc.id);
      }
      addTimeline(ctx, inc.id, "review", rerun ? "Review resolved · dispatch automation re-run" : "Review resolved by dispatcher", user.name, {});
      return { rerun };
    });
    ctx.kick();
    return c.json(result);
  });

  app.post("/incidents/:id/cad/retry", dispatcher, (c) => c.json(retryCadSync(ctx, c.req.param("id"))));

  app.post("/incidents/:id/ems/review", dispatcher, async (c) => {
    const { reviewer, note } = await c.req.json<{ reviewer: string; note?: string }>();
    if (!reviewer?.trim()) throw new HttpError(422, "reviewer_required", "Enter the reviewing clinician's name");
    const id = c.req.param("id");
    ctx.db.tx(() => {
      const t = nowIso();
      ctx.db.run(
        `INSERT INTO ems_handoffs (incident_id, review_state, reviewer, review_note, reviewed_at, updated_at) VALUES (?, 'reviewed', ?, ?, ?, ?)
         ON CONFLICT(incident_id) DO UPDATE SET review_state = 'reviewed', reviewer = excluded.reviewer, review_note = excluded.review_note, reviewed_at = excluded.reviewed_at, updated_at = excluded.updated_at`,
        id, reviewer.trim().slice(0, 80), (note ?? "").slice(0, 600), t, t,
      );
      addTimeline(ctx, id, "ems", `Clinician review recorded by ${reviewer.trim()}`, c.get("user").name, {});
    });
    return c.json({ ok: true });
  });

  app.post("/telemetry/upload", dispatcher, async (c) => {
    const { unit_id, samples } = await c.req.json<{ unit_id: string; samples: unknown }>();
    return c.json(uploadSamples(ctx, unit_id, samples));
  });
  app.post("/telemetry/:unitId/:action", dispatcher, (c) => {
    const action = c.req.param("action");
    if (!["pause", "play", "step"].includes(action)) throw new HttpError(404, "not_found", "Unknown action");
    return c.json(controlReplay(ctx, c.req.param("unitId"), action as "pause" | "play" | "step"));
  });

  app.post("/sim/flags", dispatcher, async (c) => {
    const { key, value } = await c.req.json<{ key: string; value: boolean }>();
    const allowed = ["fail_webhook_booking", "fail_webhook_response", "fixture_paused"];
    if (!allowed.includes(key)) throw new HttpError(422, "unknown_flag", "Unknown simulation flag");
    if (value) ctx.db.run("INSERT OR REPLACE INTO sim_flags VALUES (?, '1')", key);
    else ctx.db.run("DELETE FROM sim_flags WHERE key = ?", key);
    return c.json({ key, value: !!value });
  });

  app.post("/sim/reset", dispatcher, (c) => {
    resetAppData(ctx.db);
    ctx.cadDb.tx(() => {
      for (const t of ["cad_events", "cad_incidents", "cad_flags", "cad_counters"]) ctx.cadDb.run(`DELETE FROM ${t}`);
    });
    return c.json({ ok: true });
  });

  // Crew
  app.get("/crew/assignment", requireRole(ctx, "crew"), (c) => {
    const user = c.get("user");
    const unit = ctx.db.get("SELECT id, name, status, station FROM apparatus WHERE id = ?", user.unit_id);
    const inc = ctx.db.get("SELECT * FROM incidents WHERE assigned_unit_id = ? AND status NOT IN ('cleared') ORDER BY created_at DESC LIMIT 1", user.unit_id);
    return c.json({ unit, user: { name: user.name, title: user.title }, incident: inc ? opsIncidentView(ctx, inc, { full: true }) : null, server_time: nowIso() });
  });
  app.post("/crew/incidents/:id/ack", requireRole(ctx, "crew"), async (c) => {
    const { revision } = await c.req.json<{ revision: number }>();
    return c.json(acknowledge(ctx, c.get("user"), c.req.param("id"), Number(revision)));
  });
  app.post("/crew/incidents/:id/status", requireRole(ctx, "crew"), async (c) => {
    const { status } = await c.req.json<{ status: "en_route" | "on_scene" }>();
    const user = c.get("user");
    return c.json(applyUnitStatus(ctx, c.req.param("id"), user.unit_id, status, "crew", user.name));
  });
  app.post("/crew/incidents/:id/ems", requireRole(ctx, "crew"), async (c) => {
    const { text } = await c.req.json<{ text: string }>();
    const user = c.get("user");
    const id = c.req.param("id");
    const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ? AND assigned_unit_id = ?", id, user.unit_id);
    if (!inc) throw new HttpError(404, "not_assigned", "Not your incident");
    if (!text?.trim()) throw new HttpError(422, "text_required", "Describe what the crew observed");
    ctx.db.tx(() => {
      const row = ctx.db.get("SELECT observed FROM ems_handoffs WHERE incident_id = ?", id);
      const observed = parseJson<unknown[]>(row?.observed, []);
      observed.push({ text: text.trim().slice(0, 400), by: user.name, at: nowIso() });
      ctx.db.run(
        `INSERT INTO ems_handoffs (incident_id, observed, review_state, updated_at) VALUES (?, ?, 'awaiting_review', ?)
         ON CONFLICT(incident_id) DO UPDATE SET observed = excluded.observed, review_state = 'awaiting_review', updated_at = excluded.updated_at`,
        id, JSON.stringify(observed), nowIso(),
      );
      addTimeline(ctx, id, "ems", "Crew observation added for clinician review", user.name, {});
    });
    return c.json({ ok: true });
  });
  return app;
}

/** Bot-facing endpoints. Authenticated only by the run-scoped credential; no session cookies. */
export function botRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  app.get("/runs/:id/context", (c) => {
    const run = authenticateRun(ctx, c.req.param("id"), c.req.header("authorization"));
    ctx.db.run("INSERT INTO run_events (run_id, type, detail, created_at) VALUES (?, 'context_read', '{}', ?)", run.id, nowIso());
    const body = run.kind === "booking" ? bookingContext(ctx, run) : responseContext(ctx, run);
    return c.json({ ...body, run: { ...body.run, overdue: isOverdue(ctx, run) } });
  });
  app.post("/runs/:id/decision", async (c) => {
    const run = authenticateRun(ctx, c.req.param("id"), c.req.header("authorization"));
    const body = await c.req.json<Record<string, any>>().catch(() => {
      throw new HttpError(400, "invalid_json", "Body must be JSON");
    });
    const key = String(c.req.header("idempotency-key") ?? body.idempotency_key ?? "");
    const commit = run.kind === "booking" ? (r: any) => commitBookingDecision(ctx, r, body) : (r: any) => commitResponseDecision(ctx, r, body);
    const result = applyDecision(ctx, run.id, key, body, commit);
    if (result.status === 409 && result.body.error === "resource_conflict") addRunEvent(ctx, run.id, "conflict_reported", {});
    return c.json(result.body, result.status as 200);
  });
  return app;
}

export function integrationRoutes(ctx: Ctx) {
  const app = new Hono<Env>();
  app.post("/cad/events", async (c) => {
    const raw = await c.req.text();
    return c.json(handleCadInbound(ctx, raw, c.req.header("x-cad-timestamp"), c.req.header("x-cad-signature")));
  });
  return app;
}
