import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { startHarness, type Harness } from "./harness.ts";
import { overnightWindow } from "../../server/seed.ts";
import { bookingDecision, responseDecision } from "../../server/routes/fixtureBot.ts";

/**
 * Grok mode contract test. A local stand-in plays the Grok routine webhook endpoint so we can verify
 * exactly what the app sends (Authorization: Bearer <routine key>, run payload) and that a bot using only
 * the payload can read context and post decisions. This does NOT verify the external Grok service.
 */
let h: Harness;
let fake: Server;
const received: Array<{ path: string; auth: string; body: any }> = [];
let respondWith = 200;

before(async () => {
  fake = createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      received.push({ path: req.url ?? "", auth: String(req.headers.authorization ?? ""), body: JSON.parse(data || "{}") });
      res.writeHead(respondWith, { "content-type": "application/json" }).end(JSON.stringify({ ok: respondWith === 200 }));
    });
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", () => r()));
  const port = (fake.address() as { port: number }).port;
  h = await startHarness({
    botMode: "grok",
    booking: { url: `http://127.0.0.1:${port}/routines/booking`, key: "grok-booking-key" },
    response: { url: `http://127.0.0.1:${port}/routines/response`, key: "grok-response-key" },
  });
});
after(async () => {
  await h.close();
  fake.close();
});

test("grok mode: webhook carries routine bearer key and a self-describing run payload; bot completes both routines", async () => {
  const dana = await h.as("usr_dana");
  const w = overnightWindow();
  const r = await dana.post("/api/customer/coverage-requests", { site_id: "site_northgate", service_id: "svc_fire_watch", starts_at: w.startsAt, ends_at: w.endsAt, client_key: "g1" });
  const hook = await h.waitFor(async () => received.find((x) => x.path === "/routines/booking"), "booking webhook");
  assert.equal(hook.auth, "Bearer grok-booking-key");
  assert.equal(hook.body.event, "coverage.requested");
  assert.equal(hook.body.record_id, r.body.id);
  assert.match(hook.body.context_url, /\/api\/bot\/runs\/run_[a-f0-9]+\/context$/);
  assert.match(hook.body.instructions, /Routine: Book coverage/);
  assert.ok(!JSON.stringify(hook.body).includes("grok-booking-key"), "routine key is not echoed in the payload");

  const run = h.ctx.db.get("SELECT * FROM workflow_runs WHERE id = ?", hook.body.run_id);
  assert.equal(run.status, "accepted", "HTTP 200 from the routine only marks delivery accepted");
  assert.equal(run.bot, "grok");

  const auth = hook.body.auth_header.replace(/^Authorization:\s*/, "");
  const cx = await (await fetch(hook.body.context_url, { headers: { authorization: auth } })).json();
  const decision = bookingDecision(cx, hook.body.run_id, 1);
  const res = await fetch(hook.body.decision_url, { method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify(decision) });
  assert.equal(res.status, 200);
  assert.equal(h.ctx.db.get("SELECT status FROM coverage_requests WHERE id = ?", r.body.id).status, "confirmed");

  // Run token is scoped: it cannot read another run.
  const inc = await dana.post("/api/customer/incidents", { coverage_request_id: r.body.id, location_feature_id: "feat_b2", client_key: "g2" });
  const hook2 = await h.waitFor(async () => received.find((x) => x.path === "/routines/response"), "response webhook");
  assert.equal(hook2.auth, "Bearer grok-response-key");
  assert.equal(hook2.body.event, "incident.reported");
  const cross = await fetch(hook2.body.context_url, { headers: { authorization: auth } });
  assert.equal(cross.status, 401);
  const auth2 = hook2.body.auth_header.replace(/^Authorization:\s*/, "");
  const cx2 = await (await fetch(hook2.body.context_url, { headers: { authorization: auth2 } })).json();
  const res2 = await fetch(hook2.body.decision_url, { method: "POST", headers: { authorization: auth2, "content-type": "application/json" }, body: JSON.stringify(responseDecision(cx2, hook2.body.run_id)) });
  assert.equal(res2.status, 200);
  assert.equal(h.ctx.db.get("SELECT assigned_unit_id FROM incidents WHERE id = ?", inc.body.id).assigned_unit_id, "eng_2");
});

test("grok mode: a non-2xx webhook response fails the run with a retry state", async () => {
  respondWith = 404;
  const dana = await h.as("usr_dana");
  const w = overnightWindow(new Date(Date.now() + 4 * 86400000));
  const r = await dana.post("/api/customer/coverage-requests", { site_id: "site_northgate", service_id: "svc_fire_watch", starts_at: w.startsAt, ends_at: w.endsAt, client_key: "g3" });
  const run = await h.waitFor(async () => {
    const x = h.ctx.db.get("SELECT * FROM workflow_runs WHERE subject_id = ?", r.body.id);
    return x?.status === "failed" && x;
  }, "failed run", 8000);
  assert.match(run.last_error, /HTTP 404/);
  assert.equal(run.attempts, 2, "one automatic re-delivery before failing");
  respondWith = 200;
});
