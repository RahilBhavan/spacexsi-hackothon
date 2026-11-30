import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { startHarness, type Client, type Harness } from "./harness.ts";
import { overnightWindow } from "../../server/seed.ts";

let h: Harness;
let dana: Client;
let lee: Client;
let sam: Client;
let priya: Client;
let marco: Client;
const win = overnightWindow();

before(async () => {
  h = await startHarness();
  [dana, lee, sam, priya, marco] = await Promise.all(["usr_dana", "usr_lee", "usr_sam", "usr_priya", "usr_marco"].map((u) => h.as(u)));
});
after(async () => h.close());

const book = (key: string, service = "svc_fire_watch", w = win) =>
  dana.post("/api/customer/coverage-requests", { site_id: "site_northgate", service_id: service, starts_at: w.startsAt, ends_at: w.endsAt, access_notes: "Gate A code 4412", client_key: key });

const requestById = async (id: string) => ((await dana.get("/api/customer/overview")).requests as any[]).find((r) => r.id === id);
const incidentById = async (id: string) => ((await dana.get("/api/customer/overview")).incidents as any[]).find((r) => r.id === id);

let bookingId = "";
let incidentId = "";

test("roles are enforced server-side", async () => {
  assert.equal((await dana.post("/api/ops/sim/flags", { key: "fixture_paused", value: true })).status, 403);
  assert.equal((await priya.post("/api/customer/coverage-requests", {})).status, 403);
  const anon = await fetch(`${h.base}/api/customer/overview`);
  assert.equal(anon.status, 401);
  const badBot = await fetch(`${h.base}/api/bot/runs/run_x/context`, { headers: { authorization: "Bearer nope" } });
  assert.equal(badBot.status, 401);
});

test("AC1 booking: webhook → context → callback confirms one staffed shift in both apps", async () => {
  const r = await book("k-book-1");
  assert.equal(r.status, 201);
  bookingId = r.body.id;
  const dup = await book("k-book-1");
  assert.equal(dup.status, 200);
  assert.equal(dup.body.id, bookingId, "duplicate submission returns the same request");
  const req = await h.waitFor(async () => {
    const x = await requestById(bookingId);
    return x?.status === "confirmed" && x;
  }, "booking confirmed");
  assert.equal(req.reservation.crew, "Alpha watch team");
  assert.equal(req.reservation.apparatus, "Watch 7");
  const types = req.run.events.map((e: any) => e.type);
  for (const t of ["created", "webhook_sent", "accepted", "context_read", "decision_received", "succeeded"]) assert.ok(types.includes(t), `run event ${t}`);
  const board = await sam.get("/api/ops/board");
  assert.equal(board.shifts.filter((s: any) => s.ref === req.ref).length, 1);
  const count = h.ctx.db.get("SELECT COUNT(*) n FROM reservations WHERE request_id = ?", bookingId).n;
  assert.equal(count, 1);
});

test("customer scoping: another customer cannot see or act on Northgate records", async () => {
  const ov = await lee.get("/api/customer/overview");
  assert.ok(ov.requests.every((r: any) => r.id !== bookingId));
  const r = await lee.post(`/api/customer/coverage-requests/${bookingId}/retry`);
  assert.equal(r.status, 404);
  const inc = await lee.post("/api/customer/incidents", { coverage_request_id: bookingId, location_feature_id: "feat_b2", client_key: "x" });
  assert.equal(inc.status, 404);
});

test("AC2 booking exception: overlapping request cannot take the same crew or vehicle", async () => {
  const r = await book("k-book-2");
  const req = await h.waitFor(async () => {
    const x = await requestById(r.body.id);
    return x?.status === "needs_review" && x;
  }, "needs review");
  assert.match(req.exception_reason, /Watch 7/);
  assert.ok(req.alternative, "an alternative is offered");
  assert.equal(req.alternative.kind, "other_service");
  assert.equal(req.alternative.apparatus_id, "eng_3");
  assert.equal(h.ctx.db.get("SELECT COUNT(*) n FROM reservations WHERE apparatus_id = 'wat_7' AND ends_at > ?", new Date().toISOString()).n, 1);
});

test("booking conflict at commit returns 409 and the bot may retry with an updated decision", async () => {
  await sam.post("/api/ops/sim/flags", { key: "fixture_paused", value: true });
  const tomorrow = overnightWindow(new Date(Date.now() + 3 * 86400000));
  const a = await book("k-race-a", "svc_standby", tomorrow);
  const b = await book("k-race-b", "svc_standby", tomorrow);
  const runA = await h.waitFor(async () => (await requestById(a.body.id))?.run?.status === "accepted" && (await requestById(a.body.id)).run, "run a accepted");
  const runB = await h.waitFor(async () => (await requestById(b.body.id))?.run?.status === "accepted" && (await requestById(b.body.id)).run, "run b accepted");
  const post = (runId: string, body: unknown) =>
    fetch(`${h.base}/api/bot/runs/${runId}/decision`, { method: "POST", headers: { authorization: `Bearer ${h.token(runId)}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  const ok = await post(runA.id, { idempotency_key: "a1", outcome: "confirm", crew_id: "crew_bravo", apparatus_id: "eng_3", rationale: "test" });
  assert.equal(ok.status, 200);
  const conflict = await post(runB.id, { idempotency_key: "b1", outcome: "confirm", crew_id: "crew_bravo", apparatus_id: "eng_3", rationale: "test" });
  assert.equal(conflict.status, 409);
  assert.equal(((await conflict.json()) as any).error, "resource_conflict");
  const replayConflict = await post(runB.id, { idempotency_key: "b1", outcome: "confirm", crew_id: "crew_bravo", apparatus_id: "eng_3" });
  assert.equal(replayConflict.status, 409, "same key returns the same recorded answer");
  const ctxB = (await (await fetch(`${h.base}/api/bot/runs/${runB.id}/context`, { headers: { authorization: `Bearer ${h.token(runB.id)}` } })).json()) as any;
  assert.equal(ctxB.candidates.length, 0);
  const review = await post(runB.id, { idempotency_key: "b2", outcome: "needs_review", reason: "Engine 3 taken", alternative: ctxB.alternatives[0] ?? null });
  assert.equal(review.status, 200);
  assert.equal((await requestById(b.body.id)).status, "needs_review");
  await sam.post("/api/ops/sim/flags", { key: "fixture_paused", value: false });
});

test("AC7a webhook failure surfaces a retry state, and retry completes the run", async () => {
  await sam.post("/api/ops/sim/flags", { key: "fail_webhook_booking", value: true });
  const w = overnightWindow(new Date(Date.now() + 6 * 86400000));
  const r = await book("k-fail", "svc_fire_watch", w);
  const failed = await h.waitFor(async () => {
    const x = await requestById(r.body.id);
    return x?.status === "failed" && x;
  }, "failed");
  assert.equal(failed.run.status, "failed");
  assert.match(failed.run.last_error, /Simulated webhook failure/);
  const retry = await dana.post(`/api/customer/coverage-requests/${r.body.id}/retry`);
  assert.equal(retry.status, 200);
  await h.waitFor(async () => (await requestById(r.body.id))?.status === "confirmed", "confirmed after retry");
  assert.equal(h.ctx.db.get("SELECT COUNT(*) n FROM workflow_runs WHERE subject_id = ?", r.body.id).n, 1, "retry reuses the same run");
});

test("overdue runs are flagged and can be retried", async () => {
  await sam.post("/api/ops/sim/flags", { key: "fixture_paused", value: true });
  const w = overnightWindow(new Date(Date.now() + 9 * 86400000));
  const r = await book("k-overdue", "svc_fire_watch", w);
  const req = await h.waitFor(async () => {
    const x = await requestById(r.body.id);
    return x?.run?.overdue && x;
  }, "overdue", 5000);
  await sam.post("/api/ops/sim/flags", { key: "fixture_paused", value: false });
  const retry = await sam.post(`/api/ops/runs/${req.run.id}/retry`);
  assert.equal(retry.status, 200);
  await h.waitFor(async () => (await requestById(r.body.id))?.status === "confirmed", "confirmed after overdue retry");
});

test("AC3 assignment: smoke at Building 2 assigns Engine 2 (Engine 1 busy) with a sourced brief", async () => {
  const r = await dana.post("/api/customer/incidents", { coverage_request_id: bookingId, location_feature_id: "feat_b2", description: "Smoke from roof vents at Building 2", client_key: "k-inc-1" });
  assert.equal(r.status, 201);
  incidentId = r.body.id;
  const dup = await dana.post("/api/customer/incidents", { coverage_request_id: bookingId, location_feature_id: "feat_b2", client_key: "k-inc-1" });
  assert.equal(dup.body.id, incidentId);
  const inc = await h.waitFor(async () => {
    const x = await incidentById(incidentId);
    return x?.status === "assigned" && x;
  }, "assigned");
  assert.equal(inc.unit, "Engine 2");
  assert.equal(inc.revision, 1);
  const crew = await priya.get("/api/ops/crew/assignment");
  assert.equal(crew.incident.id, incidentId);
  const rev1 = crew.incident.revisions[0];
  assert.equal(rev1.location, "Building 2");
  assert.ok(rev1.facts.every((f: any) => f.source_ids.length > 0));
  assert.match(rev1.rationale, /Engine 1 is busy/);
  const other = await marco.get("/api/ops/crew/assignment");
  assert.equal(other.incident, null, "Engine 1 crew does not see the call");
  assert.equal((await marco.get(`/api/ops/incidents/${incidentId}`)).error, "not_found");
});

test("AC6a CAD record created with one external ID", async () => {
  const d = await h.waitFor(async () => {
    const x = await sam.get(`/api/ops/incidents/${incidentId}`);
    return x.cad?.state === "synced" && x;
  }, "cad synced");
  assert.match(d.cad.external_id, /^CAD-26-/);
  assert.equal(d.cad.synced_revision, 1);
});

test("AC4 fleet and status: Engine 2 moves across samples; status flows to customer", async () => {
  const first = (await sam.get("/api/ops/fleet")).units.find((u: any) => u.id === "eng_2").latest;
  await h.waitFor(async () => {
    const u = (await sam.get("/api/ops/fleet")).units.find((x: any) => x.id === "eng_2");
    return u.trail.length >= 3 && (u.latest.lat !== first.lat || u.latest.lng !== first.lng) && u;
  }, "moved");
  const fleet = await sam.get("/api/ops/fleet");
  const e1 = fleet.units.find((u: any) => u.id === "eng_1");
  assert.equal(e1.stale, true, "Engine 1 telemetry marked stale");
  const e2 = fleet.units.find((u: any) => u.id === "eng_2");
  assert.equal(e2.stale, false);
  assert.ok(e2.latest.recorded_at);
  const en = await priya.post(`/api/ops/crew/incidents/${incidentId}/status`, { status: "en_route" });
  assert.equal(en.status, 200);
  assert.equal((await incidentById(incidentId)).status, "en_route");
});

test("AC5 correction: Building 2 → 3 is revision 2 on the same incident, keeps Engine 2, rev 1 ack leaves rev 2 pending", async () => {
  const ack1 = await priya.post(`/api/ops/crew/incidents/${incidentId}/ack`, { revision: 1 });
  assert.equal(ack1.status, 200);
  const c = await dana.post(`/api/customer/incidents/${incidentId}/corrections`, { location_feature_id: "feat_b3", description: "Correction: it is Building 3, not 2", client_key: "k-corr-1" });
  assert.equal(c.status, 201);
  assert.equal(c.body.id, incidentId);
  const d = await h.waitFor(async () => {
    const x = await priya.get("/api/ops/crew/assignment");
    return x.incident?.current_revision === 2 && x.incident;
  }, "rev 2");
  assert.equal(d.unit.name, "Engine 2");
  assert.equal(d.location, "Building 3");
  assert.equal(d.acked_revision, 1);
  assert.equal(d.ack_pending, true);
  const rev2 = d.revisions[1];
  assert.ok(rev2.changed_fields.some((f: any) => f.field === "location" && /Building 3/.test(f.to)));
  const stale = await priya.post(`/api/ops/crew/incidents/${incidentId}/ack`, { revision: 1 });
  assert.equal(stale.status, 200, "repeating a recorded acknowledgment succeeds after a correction");
  assert.equal(stale.body.duplicate, true);
  assert.equal((await priya.get("/api/ops/crew/assignment")).incident.ack_pending, true, "a prior ack never clears the latest revision");
  assert.equal(h.ctx.db.get("SELECT COUNT(*) n FROM incidents").n, 1);
});

test("AC6b CAD keeps the external ID through the correction and returns an on-scene event", async () => {
  const before = (await sam.get(`/api/ops/incidents/${incidentId}`)).cad.external_id;
  const d = await h.waitFor(async () => {
    const x = await sam.get(`/api/ops/incidents/${incidentId}`);
    return x.cad?.synced_revision === 2 && x.cad.state === "synced" && x;
  }, "cad rev 2");
  assert.equal(d.cad.external_id, before);
  const state = await sam.get("/cad-sim/api/console/state");
  assert.equal(state.incidents.length, 1);
  assert.equal(state.incidents[0].revision, 2);
  const send = await sam.post(`/cad-sim/api/console/incidents/${before}/status`, { status: "on_scene" });
  assert.equal(send.status, 200);
  assert.equal(send.body.delivered, true);
  const after = await sam.get(`/api/ops/incidents/${incidentId}`);
  assert.equal(after.status, "on_scene");
  assert.ok(after.timeline.some((t: any) => /on scene \(from CAD\)/.test(t.title)));
  assert.equal((await incidentById(incidentId)).status, "on_scene");
  // forged inbound event is rejected
  const forged = await fetch(`${h.base}/api/integrations/cad/events`, { method: "POST", headers: { "x-cad-timestamp": String(Date.now()), "x-cad-signature": "bad" }, body: "{}" });
  assert.equal(forged.status, 401);
});

test("crew acknowledges revision 2", async () => {
  const r = await priya.post(`/api/ops/crew/incidents/${incidentId}/ack`, { revision: 2 });
  assert.equal(r.status, 200);
  assert.equal((await priya.get("/api/ops/crew/assignment")).incident.ack_pending, false);
});

test("AC7b duplicate success callback creates no second assignment or revision; delayed callback cannot overwrite", async () => {
  const d = await sam.get(`/api/ops/incidents/${incidentId}`);
  const assignRun = d.runs[0];
  const replay = await sam.post(`/api/ops/runs/${assignRun.id}/replay-callback`);
  assert.equal(replay.body.result.replayed, true);
  const delayed = await sam.post(`/api/ops/incidents/${incidentId}/simulate-delayed-callback`);
  assert.equal(delayed.body.http_status, 409);
  assert.equal(delayed.body.result.error, "run_closed");
  const bookingRun = (await requestById(bookingId)).run;
  const rb = await sam.post(`/api/ops/runs/${bookingRun.id}/replay-callback`);
  assert.equal(rb.body.result.replayed, true);
  assert.equal(h.ctx.db.get("SELECT COUNT(*) n FROM reservations WHERE request_id = ?", bookingId).n, 1);
  assert.equal(h.ctx.db.get("SELECT COUNT(*) n FROM brief_revisions WHERE incident_id = ?", incidentId).n, 2);
  assert.equal((await sam.get(`/api/ops/incidents/${incidentId}`)).current_revision, 2);
});

test("AC7c stale decision (based on an older revision) is rejected and queued for review", async () => {
  await sam.post("/api/ops/sim/flags", { key: "fixture_paused", value: true });
  const c1 = await dana.post(`/api/customer/incidents/${incidentId}/corrections`, { location_feature_id: "feat_b2", client_key: "k-corr-2" });
  const c2 = await dana.post(`/api/customer/incidents/${incidentId}/corrections`, { location_feature_id: "feat_gate", client_key: "k-corr-3" });
  assert.equal(c1.status, 201);
  assert.equal(c2.status, 201);
  const runs = await h.waitFor(async () => {
    const x = await sam.get(`/api/ops/incidents/${incidentId}`);
    const open = x.runs.filter((r: any) => r.status === "accepted");
    return open.length === 2 && open;
  }, "two open runs");
  const decide = async (runId: string, feature: string, key: string) => {
    const cx = (await (await fetch(`${h.base}/api/bot/runs/${runId}/context`, { headers: { authorization: `Bearer ${h.token(runId)}` } })).json()) as any;
    const body = {
      idempotency_key: key, base_revision: 2, outcome: "revise", unit_id: "eng_2", location_feature_id: feature, summary: "test",
      facts: [{ field: "location", value: feature, source_ids: [cx.trigger.source_report_id] }], changed_fields: ["location"], rationale: "test",
    };
    return fetch(`${h.base}/api/bot/runs/${runId}/decision`, { method: "POST", headers: { authorization: `Bearer ${h.token(runId)}`, "content-type": "application/json" }, body: JSON.stringify(body) });
  };
  const newer = await decide(runs[1].id, "feat_gate", "n1");
  assert.equal(newer.status, 200);
  const older = await decide(runs[0].id, "feat_b2", "o1");
  assert.equal(older.status, 409);
  assert.equal(((await older.json()) as any).error, "stale_revision");
  const d = await sam.get(`/api/ops/incidents/${incidentId}`);
  assert.equal(d.current_revision, 3);
  assert.equal(d.location, "Gate A");
  assert.equal(d.runs.find((r: any) => r.id === runs[0].id).status, "needs_review");
  await sam.post("/api/ops/sim/flags", { key: "fixture_paused", value: false });
});

test("dispatcher resolves the stale-decision review item", async () => {
  const before = await sam.get(`/api/ops/incidents/${incidentId}`);
  assert.match(before.review_reason, /arrived after revision 3/);
  const board = await sam.get("/api/ops/board");
  assert.ok(board.review.some((r: any) => r.id === incidentId));
  const r = await sam.post(`/api/ops/incidents/${incidentId}/review/resolve`);
  assert.equal(r.status, 200);
  assert.equal(r.body.rerun, false, "assigned incident keeps its unit; no re-run");
  assert.equal((await sam.get(`/api/ops/incidents/${incidentId}`)).review_reason, null);
  assert.equal((await sam.post(`/api/ops/incidents/${incidentId}/review/resolve`)).status, 409);
});

test("CAD sync failure keeps the brief and shows retry; retry syncs", async () => {
  await sam.post("/cad-sim/api/console/flags", { drop_next_upsert: true });
  await priya.post(`/api/ops/crew/incidents/${incidentId}/ack`, { revision: 3 });
  const inc2 = await dana.post(`/api/customer/incidents/${incidentId}/corrections`, { location_feature_id: "feat_b3", client_key: "k-corr-4" });
  assert.equal(inc2.status, 201);
  const failed = await h.waitFor(async () => {
    const x = await sam.get(`/api/ops/incidents/${incidentId}`);
    return x.cad.state === "failed" && x;
  }, "cad failed");
  assert.equal(failed.current_revision, 4, "brief revision is not rolled back");
  const retry = await sam.post(`/api/ops/incidents/${incidentId}/cad/retry`);
  assert.equal(retry.status, 200);
  await h.waitFor(async () => {
    const x = await sam.get(`/api/ops/incidents/${incidentId}`);
    return x.cad.state === "synced" && x.cad.synced_revision === 4;
  }, "cad resynced");
});

test("telemetry upload accepts timestamped samples and ignores duplicates", async () => {
  const t = Date.now() - 5000;
  const samples = [
    { lat: 40.02, lng: -75.01, recorded_at: new Date(t - 2000).toISOString() },
    { lat: 40.021, lng: -75.011, recorded_at: new Date(t).toISOString() },
  ];
  const r = await sam.post("/api/ops/telemetry/upload", { unit_id: "eng_3", samples });
  assert.deepEqual(r.body, { inserted: 2, ignored_duplicates: 0 });
  const again = await sam.post("/api/ops/telemetry/upload", { unit_id: "eng_3", samples });
  assert.deepEqual(again.body, { inserted: 0, ignored_duplicates: 2 });
});

test("EMS handoff: crew observation then clinician review", async () => {
  assert.equal((await priya.post(`/api/ops/crew/incidents/${incidentId}/ems`, { text: "One worker coughing, walking, outside Building 3 (fictional)" })).status, 200);
  const d = await sam.get(`/api/ops/incidents/${incidentId}`);
  assert.equal(d.ems.review_state, "awaiting_review");
  assert.equal((await sam.post(`/api/ops/incidents/${incidentId}/ems/review`, { reviewer: "Dr. A. Clinician (fictional)" })).status, 200);
  assert.equal((await sam.get(`/api/ops/incidents/${incidentId}`)).ems.review_state, "reviewed");
});
