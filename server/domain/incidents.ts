import type { Ctx } from "../context.ts";
import { nextCounter, type Row } from "../db.ts";
import { HttpError, newId, nowIso, parseJson } from "../util.ts";
import { addRunEvent, closeRun, createRun, OPEN_STATUSES, runSummary } from "./runs.ts";
import { latestSample, startReplay } from "./telemetry.ts";

export type UnitStatus = "assigned" | "en_route" | "on_scene";
const STATUS_ORDER: Record<string, number> = { assigned: 1, en_route: 2, on_scene: 3, cleared: 4 };
export const STATUS_LABEL: Record<string, string> = {
  reported: "Reported · awaiting dispatch",
  needs_review: "Dispatch review",
  assigned: "Unit assigned",
  en_route: "En route",
  on_scene: "On scene",
  cleared: "Cleared",
};

export function addTimeline(ctx: Ctx, incidentId: string, kind: string, title: string, actor: string, detail: Record<string, unknown> = {}) {
  ctx.db.run("INSERT INTO timeline (incident_id, kind, title, detail, actor, created_at) VALUES (?,?,?,?,?,?)", incidentId, kind, title, JSON.stringify(detail), actor, nowIso());
}

/** Record the desired CAD state. The CAD worker pushes it (outbox, idempotent upsert by app incident ID). */
export function desireCadSync(ctx: Ctx, incidentId: string) {
  const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ?", incidentId)!;
  const t = nowIso();
  ctx.db.run(
    `INSERT INTO cad_sync (incident_id, desired_revision, desired_status, state, next_attempt_at) VALUES (?,?,?, 'pending', ?)
     ON CONFLICT(incident_id) DO UPDATE SET desired_revision = excluded.desired_revision, desired_status = excluded.desired_status,
       state = 'pending', next_attempt_at = excluded.next_attempt_at, last_error = NULL`,
    incidentId, inc.current_revision, inc.status, t,
  );
  ctx.kick();
}

function features(ctx: Ctx, siteId: string) {
  return ctx.db.all("SELECT * FROM site_features WHERE site_id = ? ORDER BY kind, label", siteId);
}

function requireConfirmedCoverage(ctx: Ctx, user: Row, coverageId: string) {
  const cov = ctx.db.get("SELECT * FROM coverage_requests WHERE id = ? AND customer_id = ?", coverageId ?? "", user.customer_id);
  if (!cov) throw new HttpError(404, "coverage_not_found", "Coverage booking not found");
  if (cov.status !== "confirmed") throw new HttpError(409, "coverage_not_confirmed", "Incidents can only be reported against confirmed coverage");
  return cov;
}

export function createIncident(
  ctx: Ctx,
  user: Row,
  input: { coverage_request_id: string; location_feature_id: string; description: string; client_key: string },
  requestLogId: string,
) {
  const cov = requireConfirmedCoverage(ctx, user, input.coverage_request_id);
  const feat = ctx.db.get("SELECT * FROM site_features WHERE id = ? AND site_id = ?", input.location_feature_id ?? "", cov.site_id);
  if (!feat) throw new HttpError(422, "invalid_location", "Choose a building or gate on this site");
  const description = String(input.description ?? "").trim().slice(0, 600) || `Smoke reported at ${feat.label}`;
  const clientKey = String(input.client_key ?? "").slice(0, 100);
  if (!clientKey) throw new HttpError(400, "client_key_required", "Missing client_key");
  return ctx.db.tx(() => {
    const dup = ctx.db.get("SELECT id FROM incidents WHERE customer_id = ? AND client_key = ?", user.customer_id, clientKey);
    if (dup) return { id: dup.id as string, duplicate: true };
    const id = newId("inc");
    const ref = `PFP-${String(nextCounter(ctx.db, "PFP")).padStart(4, "0")}`;
    const t = nowIso();
    ctx.db.run(
      `INSERT INTO incidents (id, ref, customer_id, site_id, coverage_request_id, nature, status, current_revision, location_feature_id, client_key, created_at, updated_at)
       VALUES (?,?,?,?,?, 'Smoke reported', 'reported', 0, ?, ?, ?, ?)`,
      id, ref, user.customer_id, cov.site_id, cov.id, feat.id, clientKey, t, t,
    );
    const srId = newId("sr");
    const srRef = `SR-${String(nextCounter(ctx.db, "SR")).padStart(4, "0")}`;
    ctx.db.run(
      "INSERT INTO source_reports VALUES (?,?,?, 'initial', ?, ?, ?, ?, ?, ?)",
      srId, srRef, id, user.id, feat.id, feat.label, description, `${clientKey}:initial`, t,
    );
    addTimeline(ctx, id, "report", `${srRef} · Smoke reported at ${feat.label}`, user.name, { source_report: srRef, description });
    createRun(ctx, { kind: "response", subjectId: id, customerId: user.customer_id, sourceReportId: srId, baseRevision: 0, requestLogId });
    ctx.kick();
    return { id, duplicate: false };
  });
}

export function createCorrection(
  ctx: Ctx,
  user: Row,
  incidentId: string,
  input: { location_feature_id: string; description?: string; client_key: string },
  requestLogId: string,
) {
  const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ? AND customer_id = ?", incidentId, user.customer_id);
  if (!inc) throw new HttpError(404, "incident_not_found", "Incident not found");
  requireConfirmedCoverage(ctx, user, inc.coverage_request_id);
  if (inc.status === "cleared") throw new HttpError(409, "incident_cleared", "This incident is closed");
  const feat = ctx.db.get("SELECT * FROM site_features WHERE id = ? AND site_id = ?", input.location_feature_id ?? "", inc.site_id);
  if (!feat) throw new HttpError(422, "invalid_location", "Choose a building or gate on this site");
  const clientKey = String(input.client_key ?? "").slice(0, 100);
  if (!clientKey) throw new HttpError(400, "client_key_required", "Missing client_key");
  const description = String(input.description ?? "").trim().slice(0, 600) || `Correction: smoke is at ${feat.label}`;
  return ctx.db.tx(() => {
    const dup = ctx.db.get("SELECT id FROM source_reports WHERE client_key = ?", `${clientKey}:correction`);
    if (dup) return { id: incidentId, source_report_id: dup.id as string, duplicate: true };
    const srId = newId("sr");
    const srRef = `SR-${String(nextCounter(ctx.db, "SR")).padStart(4, "0")}`;
    const t = nowIso();
    ctx.db.run(
      "INSERT INTO source_reports VALUES (?,?,?, 'correction', ?, ?, ?, ?, ?, ?)",
      srId, srRef, inc.id, user.id, feat.id, feat.label, description, `${clientKey}:correction`, t,
    );
    ctx.db.run("UPDATE incidents SET updated_at = ? WHERE id = ?", t, inc.id);
    addTimeline(ctx, inc.id, "report", `${srRef} · Correction: location is ${feat.label}`, user.name, { source_report: srRef, description });
    createRun(ctx, { kind: "response", subjectId: inc.id, customerId: user.customer_id, sourceReportId: srId, baseRevision: inc.current_revision, requestLogId });
    ctx.kick();
    return { id: inc.id, source_report_id: srId, duplicate: false };
  });
}

function haversineKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function currentRevision(ctx: Ctx, incidentId: string) {
  return ctx.db.get("SELECT * FROM brief_revisions WHERE incident_id = ? ORDER BY revision DESC LIMIT 1", incidentId);
}

export function responseContext(ctx: Ctx, run: Row) {
  const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ?", run.subject_id)!;
  const site = ctx.db.get("SELECT id, name, address, hazards, lat, lng FROM sites WHERE id = ?", inc.site_id)!;
  const feats = features(ctx, inc.site_id);
  const reports = ctx.db.all("SELECT * FROM source_reports WHERE incident_id = ? ORDER BY created_at", inc.id);
  const trigger = reports.find((r) => r.id === run.source_report_id) ?? reports[reports.length - 1];
  const rev = currentRevision(ctx, inc.id);
  const target = feats.find((f) => f.id === trigger?.location_feature_id) ?? site;
  const units = ctx.db.all("SELECT * FROM apparatus WHERE dispatchable = 1 ORDER BY id").map((u) => {
    const s = latestSample(ctx, u.id);
    const pos = s ?? { lat: u.station_lat, lng: u.station_lng };
    const km = haversineKm(pos, target);
    const eligible = u.status === "available";
    return {
      id: u.id,
      name: u.name,
      status: u.status,
      status_note: u.status_note,
      capabilities: parseJson(u.capabilities, []),
      eligible,
      ineligible_reason: eligible ? null : u.status_note ?? `Unit is ${u.status}`,
      position: { lat: pos.lat, lng: pos.lng, recorded_at: s?.recorded_at ?? null, source: s?.source ?? "station" },
      distance_km: Number(km.toFixed(2)),
      eta_minutes: Math.max(2, Math.round((km / 40) * 60 + 1)),
    };
  });
  return {
    simulation: true,
    notice: "Simulated apparatus and fictional site. Not connected to real 911 or real apparatus.",
    run: { id: run.id, kind: run.kind, status: run.status },
    trigger: { kind: trigger?.kind === "correction" ? "correction" : "new", source_report_id: trigger?.ref, location_feature_id: trigger?.location_feature_id, location_text: trigger?.location_text, description: trigger?.description },
    expected_base_revision: inc.current_revision,
    incident: { id: inc.id, ref: inc.ref, nature: inc.nature, status: inc.status, current_revision: inc.current_revision },
    site: { id: site.id, name: site.name, address: site.address, hazards: site.hazards },
    site_features: feats.map((f) => ({ id: f.id, kind: f.kind, label: f.label, notes: f.notes })),
    source_reports: reports.map((r) => ({ id: r.ref, kind: r.kind, location_feature_id: r.location_feature_id, location_text: r.location_text, description: r.description, created_at: r.created_at })),
    assignment: inc.assigned_unit_id ? { unit_id: inc.assigned_unit_id, revision: inc.current_revision } : null,
    current_brief: rev ? { revision: rev.revision, summary: rev.summary, location_feature_id: rev.location_feature_id, facts: parseJson(rev.facts, []) } : null,
    units,
    decision_schema: {
      assign: { idempotency_key: "string", base_revision: "number", outcome: "assign", unit_id: "string", location_feature_id: "string", rationale: "string", summary: "string", facts: "[{field, value, source_ids[]}]" },
      revise: { idempotency_key: "string", base_revision: "number", outcome: "revise", unit_id: "string (must equal assignment.unit_id)", location_feature_id: "string", rationale: "string", summary: "string", facts: "[...]", changed_fields: "string[]" },
      needs_review: { idempotency_key: "string", base_revision: "number", outcome: "needs_review", reason: "string" },
    },
  };
}

interface Fact {
  field: string;
  label?: string;
  value: string;
  source_ids: string[];
}

function validateFacts(ctx: Ctx, inc: Row, raw: unknown): Fact[] {
  if (!Array.isArray(raw) || !raw.length) throw new HttpError(422, "facts_required", "Brief needs facts with source_ids");
  const reportRefs = new Set(ctx.db.all("SELECT ref FROM source_reports WHERE incident_id = ?", inc.id).map((r) => r.ref));
  const siteRefs = new Set([inc.site_id, ...features(ctx, inc.site_id).map((f) => f.id)]);
  return raw.slice(0, 12).map((f: any) => {
    const sources = Array.isArray(f?.source_ids) ? f.source_ids.map(String) : [];
    if (!f?.field || !f?.value || !sources.length) throw new HttpError(422, "invalid_fact", "Each fact needs field, value and source_ids");
    const unknown = sources.filter((s: string) => !reportRefs.has(s) && !siteRefs.has(s));
    if (unknown.length) throw new HttpError(422, "unknown_source", `Unknown source ids: ${unknown.join(", ")}`);
    return { field: String(f.field).slice(0, 40), label: f.label ? String(f.label).slice(0, 60) : undefined, value: String(f.value).slice(0, 400), source_ids: sources };
  });
}

function diffFacts(prev: Fact[], next: Fact[]) {
  const before = new Map(prev.map((f) => [f.field, f.value]));
  return next.filter((f) => before.get(f.field) !== f.value).map((f) => ({ field: f.field, from: before.get(f.field) ?? null, to: f.value }));
}

export function commitResponseDecision(ctx: Ctx, run: Row, body: Record<string, any>) {
  const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ?", run.subject_id)!;
  const base = Number(body.base_revision);
  const t = nowIso();
  if (!Number.isInteger(base)) throw new HttpError(422, "base_revision_required", "base_revision is required");
  if (base !== inc.current_revision) {
    const reason = `Decision was based on revision ${base}; incident is now at revision ${inc.current_revision}. Dispatcher review queued.`;
    throw new HttpError(409, "stale_revision", reason, {
      current_revision: inc.current_revision,
      close_run: "needs_review",
      on_close: () => {
        addTimeline(ctx, inc.id, "review", `Stale bot decision rejected (based on rev ${base}, current rev ${inc.current_revision})`, "backend", { run_id: run.id });
        ctx.db.run("UPDATE incidents SET review_reason = ?, updated_at = ? WHERE id = ?", `A bot decision based on revision ${base} arrived after revision ${inc.current_revision}. Check the latest report is reflected in the brief.`, t, inc.id);
      },
    });
  }
  if (body.outcome === "needs_review") {
    const reason = String(body.reason ?? "").slice(0, 600) || "Bot requested dispatcher review";
    if (!inc.assigned_unit_id) ctx.db.run("UPDATE incidents SET status = 'needs_review', review_reason = ?, updated_at = ? WHERE id = ?", reason, t, inc.id);
    else ctx.db.run("UPDATE incidents SET review_reason = ?, updated_at = ? WHERE id = ?", reason, t, inc.id);
    addTimeline(ctx, inc.id, "review", "Dispatch review requested by bot", run.bot === "grok" ? "Grok Bot" : "Fixture bot", { reason, run_id: run.id });
    closeRun(ctx, run.id, "needs_review", { reason });
    return { incident_status: inc.assigned_unit_id ? inc.status : "needs_review", review_reason: reason };
  }
  const outcome = body.outcome;
  if (outcome !== "assign" && outcome !== "revise") throw new HttpError(422, "invalid_outcome", "outcome must be assign, revise or needs_review");
  const unitId = String(body.unit_id ?? "");
  const feat = ctx.db.get("SELECT * FROM site_features WHERE id = ? AND site_id = ?", String(body.location_feature_id ?? ""), inc.site_id);
  if (!feat) throw new HttpError(422, "invalid_location", "location_feature_id must be a feature of this site");
  const facts = validateFacts(ctx, inc, body.facts);
  const summary = String(body.summary ?? "").slice(0, 300) || `${inc.nature} at ${feat.label}`;
  const rationale = String(body.rationale ?? "").slice(0, 1000);
  const actor = run.bot === "grok" ? "Grok Bot" : "Fixture bot";

  if (outcome === "assign") {
    if (inc.assigned_unit_id) throw new HttpError(409, "already_assigned", "Incident already has an assigned unit; submit a revise decision");
    const unit = ctx.db.get("SELECT * FROM apparatus WHERE id = ? AND dispatchable = 1", unitId);
    if (!unit) throw new HttpError(422, "unit_not_dispatchable", "unit_id must be a dispatchable unit from context");
    const claimed = ctx.db.run("UPDATE apparatus SET status = 'assigned', current_incident_id = ?, status_updated_at = ? WHERE id = ? AND status = 'available'", inc.id, t, unit.id);
    if (Number(claimed.changes) !== 1) throw new HttpError(409, "unit_unavailable", `${unit.name} is ${unit.status}. Refresh context and choose an eligible unit.`);
    const revision = 1;
    ctx.db.run(
      "INSERT INTO brief_revisions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
      newId("rev"), inc.id, revision, base, run.id, unit.id, feat.id, summary, JSON.stringify(facts), JSON.stringify([]), JSON.stringify([...new Set(facts.flatMap((f) => f.source_ids))]), rationale, t,
    );
    ctx.db.run("UPDATE incidents SET status = 'assigned', assigned_unit_id = ?, current_revision = ?, location_feature_id = ?, review_reason = NULL, updated_at = ? WHERE id = ?", unit.id, revision, feat.id, t, inc.id);
    ctx.db.run("INSERT INTO unit_status_events (id, unit_id, incident_id, status, source, created_at) VALUES (?,?,?, 'assigned', 'bot', ?)", newId("use"), unit.id, inc.id, t);
    addTimeline(ctx, inc.id, "bot", `${actor} assigned ${unit.name}`, actor, { run_id: run.id, rationale });
    addTimeline(ctx, inc.id, "revision", `Revision 1 published · ${feat.label}`, actor, { revision, summary });
    desireCadSync(ctx, inc.id);
    startReplay(ctx, unit.id, inc.id, feat);
    closeRun(ctx, run.id, "succeeded", { unit_id: unit.id, unit: unit.name, revision, rationale });
    addRunEvent(ctx, run.id, "committed", { revision, unit: unit.name });
    return { incident_status: "assigned", unit_id: unit.id, revision };
  }

  // revise: same unit, new revision on the same incident
  if (!inc.assigned_unit_id) throw new HttpError(409, "not_assigned", "No assignment to revise; submit an assign decision");
  if (unitId !== inc.assigned_unit_id) throw new HttpError(422, "must_retain_unit", "A correction must keep the current unit");
  const prev = currentRevision(ctx, inc.id)!;
  const changes = diffFacts(parseJson<Fact[]>(prev.facts, []), facts);
  const declared = Array.isArray(body.changed_fields) ? body.changed_fields.map(String) : [];
  if (prev.location_feature_id !== feat.id && !changes.some((c) => c.field === "location")) {
    const prevFeat = ctx.db.get("SELECT label FROM site_features WHERE id = ?", prev.location_feature_id);
    changes.unshift({ field: "location", from: prevFeat?.label ?? null, to: feat.label });
  }
  if (!changes.length && !declared.length) throw new HttpError(422, "no_changes", "A revision must change at least one field");
  const revision = inc.current_revision + 1;
  ctx.db.run(
    "INSERT INTO brief_revisions VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
    newId("rev"), inc.id, revision, base, run.id, inc.assigned_unit_id, feat.id, summary, JSON.stringify(facts), JSON.stringify(changes), JSON.stringify([...new Set(facts.flatMap((f) => f.source_ids))]), rationale, t,
  );
  ctx.db.run("UPDATE incidents SET current_revision = ?, location_feature_id = ?, review_reason = NULL, updated_at = ? WHERE id = ?", revision, feat.id, t, inc.id);
  addTimeline(ctx, inc.id, "bot", `${actor} proposed revision ${revision}; unit retained`, actor, { run_id: run.id, rationale });
  addTimeline(ctx, inc.id, "revision", `Revision ${revision} published · ${changes.map((c) => `${c.field}: ${c.from ?? "—"} → ${c.to}`).join("; ")}`, actor, { revision, changes });
  desireCadSync(ctx, inc.id);
  closeRun(ctx, run.id, "succeeded", { unit_id: inc.assigned_unit_id, revision, changes, rationale });
  addRunEvent(ctx, run.id, "committed", { revision });
  return { incident_status: inc.status, unit_id: inc.assigned_unit_id, revision, changes };
}

export function acknowledge(ctx: Ctx, user: Row, incidentId: string, revision: number) {
  return ctx.db.tx(() => {
    const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ?", incidentId);
    if (!inc || inc.assigned_unit_id !== user.unit_id) throw new HttpError(404, "not_assigned", "This incident is not assigned to your unit");
    const existing = ctx.db.get("SELECT * FROM acknowledgments WHERE incident_id = ? AND unit_id = ? AND revision = ?", inc.id, user.unit_id, revision);
    if (existing) return { revision, duplicate: true };
    if (revision !== inc.current_revision)
      throw new HttpError(409, "revision_superseded", `Revision ${revision} is no longer current. Review revision ${inc.current_revision} before acknowledging.`, { current_revision: inc.current_revision });
    const t = nowIso();
    ctx.db.run("INSERT INTO acknowledgments VALUES (?,?,?,?,?,?)", newId("ack"), inc.id, user.unit_id, revision, user.id, t);
    const unit = ctx.db.get("SELECT name FROM apparatus WHERE id = ?", user.unit_id);
    addTimeline(ctx, inc.id, "ack", `${unit?.name} acknowledged revision ${revision}`, user.name, { revision });
    return { revision, duplicate: false };
  });
}

/** Apply a unit status change from the crew, the CAD simulator or dispatch. Forward-only. */
export function applyUnitStatus(ctx: Ctx, incidentId: string, unitId: string, status: UnitStatus, source: "crew" | "cad" | "dispatch", actor: string, externalEventId?: string) {
  return ctx.db.tx(() => {
    if (externalEventId && ctx.db.get("SELECT 1 FROM unit_status_events WHERE external_event_id = ?", externalEventId)) return { duplicate: true, status };
    const inc = ctx.db.get("SELECT * FROM incidents WHERE id = ?", incidentId);
    if (!inc || inc.assigned_unit_id !== unitId) throw new HttpError(404, "not_assigned", "Unit is not assigned to this incident");
    if (!(status in STATUS_ORDER)) throw new HttpError(422, "invalid_status", "Status must be en_route or on_scene");
    if (STATUS_ORDER[status] <= (STATUS_ORDER[inc.status] ?? 0)) {
      if (status === inc.status) return { duplicate: true, status };
      throw new HttpError(409, "invalid_transition", `Unit is already ${inc.status.replace("_", " ")}`);
    }
    const t = nowIso();
    ctx.db.run("UPDATE incidents SET status = ?, updated_at = ? WHERE id = ?", status, t, inc.id);
    ctx.db.run("UPDATE apparatus SET status = ?, status_updated_at = ? WHERE id = ?", status, t, unitId);
    ctx.db.run("INSERT INTO unit_status_events (id, unit_id, incident_id, status, source, external_event_id, created_at) VALUES (?,?,?,?,?,?,?)", newId("use"), unitId, inc.id, status, source, externalEventId ?? null, t);
    const unit = ctx.db.get("SELECT name FROM apparatus WHERE id = ?", unitId);
    addTimeline(ctx, inc.id, "status", `${unit?.name} ${status === "en_route" ? "en route" : "on scene"}${source === "cad" ? " (from CAD)" : ""}`, actor, { status, source });
    desireCadSync(ctx, inc.id);
    return { duplicate: false, status };
  });
}

export function incidentRuns(ctx: Ctx, incidentId: string) {
  return ctx.db.all("SELECT * FROM workflow_runs WHERE kind = 'response' AND subject_id = ? ORDER BY created_at", incidentId);
}

function featureLabel(ctx: Ctx, id: string | null) {
  return id ? ctx.db.get("SELECT label FROM site_features WHERE id = ?", id)?.label ?? null : null;
}

/** Customer-safe view: status, unit, revision count. No crew internals. */
export function customerIncidentView(ctx: Ctx, inc: Row) {
  const unit = inc.assigned_unit_id ? ctx.db.get("SELECT name FROM apparatus WHERE id = ?", inc.assigned_unit_id) : null;
  const runs = incidentRuns(ctx, inc.id);
  const latest = runs[runs.length - 1];
  const reports = ctx.db.all("SELECT ref, kind, location_text, description, created_at FROM source_reports WHERE incident_id = ? ORDER BY created_at", inc.id);
  const statusEvents = ctx.db.all("SELECT status, source, created_at FROM unit_status_events WHERE incident_id = ? ORDER BY created_at", inc.id);
  return {
    id: inc.id,
    ref: inc.ref,
    status: inc.status,
    status_label: STATUS_LABEL[inc.status],
    location: featureLabel(ctx, inc.location_feature_id),
    unit: unit?.name ?? null,
    revision: inc.current_revision,
    review_reason: inc.review_reason,
    created_at: inc.created_at,
    updated_at: inc.updated_at,
    coverage_request_id: inc.coverage_request_id,
    reports,
    status_events: statusEvents,
    automation: runSummary(ctx, latest),
    automation_pending: runs.some((r) => OPEN_STATUSES.includes(r.status)),
  };
}

export function opsIncidentView(ctx: Ctx, inc: Row, opts: { full: boolean }) {
  const unit = inc.assigned_unit_id ? ctx.db.get("SELECT id, name, status FROM apparatus WHERE id = ?", inc.assigned_unit_id) : null;
  const site = ctx.db.get("SELECT id, name, address, hazards FROM sites WHERE id = ?", inc.site_id);
  const customer = ctx.db.get("SELECT name FROM customers WHERE id = ?", inc.customer_id);
  const revisions = ctx.db.all("SELECT * FROM brief_revisions WHERE incident_id = ? ORDER BY revision", inc.id).map((r) => ({
    revision: r.revision,
    base_revision: r.base_revision,
    run_id: r.run_id,
    location: featureLabel(ctx, r.location_feature_id),
    location_feature_id: r.location_feature_id,
    summary: r.summary,
    facts: parseJson<Fact[]>(r.facts, []),
    changed_fields: parseJson<Array<{ field: string; from: string | null; to: string }>>(r.changed_fields, []),
    source_ids: parseJson<string[]>(r.source_ids, []),
    rationale: r.rationale,
    created_at: r.created_at,
  }));
  const acks = ctx.db.all("SELECT a.revision, a.unit_id, a.created_at, u.name user_name FROM acknowledgments a JOIN users u ON u.id = a.user_id WHERE incident_id = ? ORDER BY revision", inc.id);
  const latestAck = acks.filter((a) => a.unit_id === inc.assigned_unit_id).reduce((m, a) => Math.max(m, a.revision), 0);
  const cad = ctx.db.get("SELECT * FROM cad_sync WHERE incident_id = ?", inc.id);
  const runs = incidentRuns(ctx, inc.id);
  const base = {
    id: inc.id,
    ref: inc.ref,
    nature: inc.nature,
    status: inc.status,
    status_label: STATUS_LABEL[inc.status],
    customer: customer?.name,
    site,
    location: featureLabel(ctx, inc.location_feature_id),
    location_feature_id: inc.location_feature_id,
    unit,
    current_revision: inc.current_revision,
    acked_revision: latestAck,
    ack_pending: inc.current_revision > 0 && latestAck < inc.current_revision,
    review_reason: inc.review_reason,
    created_at: inc.created_at,
    updated_at: inc.updated_at,
    cad: cad
      ? { external_id: cad.external_id, state: cad.state, desired_revision: cad.desired_revision, synced_revision: cad.synced_revision, desired_status: cad.desired_status, synced_status: cad.synced_status, attempts: cad.attempts, last_error: cad.last_error, synced_at: cad.synced_at }
      : null,
    latest_run: runSummary(ctx, runs[runs.length - 1]),
  };
  if (!opts.full) return base;
  const reports = ctx.db.all("SELECT * FROM source_reports WHERE incident_id = ? ORDER BY created_at", inc.id).map((r) => ({ id: r.ref, kind: r.kind, location: r.location_text, description: r.description, created_at: r.created_at }));
  const timeline = ctx.db.all("SELECT kind, title, detail, actor, created_at FROM timeline WHERE incident_id = ? ORDER BY id", inc.id).map((e) => ({ ...e, detail: parseJson(e.detail, {}) }));
  const ems = ctx.db.get("SELECT * FROM ems_handoffs WHERE incident_id = ?", inc.id);
  const feats = features(ctx, inc.site_id).map((f) => ({ id: f.id, kind: f.kind, label: f.label, notes: f.notes, lat: f.lat, lng: f.lng }));
  return {
    ...base,
    reports,
    revisions,
    acks,
    timeline,
    runs: runs.map((r) => runSummary(ctx, r)),
    site_features: feats,
    ems: {
      reported: reports.map((r) => ({ source: r.id, text: r.description })),
      observed: parseJson<Array<{ text: string; by: string; at: string }>>(ems?.observed, []),
      review_state: ems?.review_state ?? "not_started",
      reviewer: ems?.reviewer ?? null,
      review_note: ems?.review_note ?? null,
      reviewed_at: ems?.reviewed_at ?? null,
    },
  };
}
