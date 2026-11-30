import { Hono } from "hono";
import type { Ctx } from "../context.ts";
import { HttpError, log, safeEqual } from "../util.ts";

/**
 * Local fixture bot — SIMULATION ONLY.
 * Stands in for a Grok Bot routine when BOT_MODE=fixture. It uses the exact public contract a Grok
 * routine uses: accept the webhook with 200, GET the run-scoped context, POST a decision.
 */
export function fixtureBotRoutes(ctx: Ctx) {
  const app = new Hono();
  const handle = (kind: "booking" | "response") => async (c: any) => {
    const auth = c.req.header("authorization") ?? "";
    if (!safeEqual(auth, `Bearer ${ctx.cfg.fixtureKey}`)) throw new HttpError(401, "bad_key", "Fixture bot key required");
    const payload = await c.req.json();
    const paused = ctx.db.get("SELECT value FROM sim_flags WHERE key = 'fixture_paused'")?.value === "1";
    if (!paused) setTimeout(() => runFixture(ctx, kind, payload).catch((e) => log("error", "fixture_bot.error", { run_id: payload.run_id, error: (e as Error).message })), ctx.cfg.fixtureDelayMs);
    else log("info", "fixture_bot.paused", { run_id: payload.run_id });
    return c.json({ accepted: true, simulation: true });
  };
  app.post("/booking", handle("booking"));
  app.post("/response", handle("response"));
  return app;
}

function internalUrl(ctx: Ctx, url: string) {
  return url.replace(ctx.cfg.publicBaseUrl, ctx.cfg.internalBaseUrl);
}

async function runFixture(ctx: Ctx, kind: "booking" | "response", payload: any) {
  const auth = payload.auth_header.replace(/^Authorization:\s*/i, "");
  const call = async (url: string, body?: unknown) => {
    const res = await fetch(internalUrl(ctx, url), {
      method: body ? "POST" : "GET",
      headers: { authorization: auth, "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: res.status, json: (await res.json()) as any };
  };
  if (kind === "booking") {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const { json: cx } = await call(payload.context_url);
      const decision = bookingDecision(cx, payload.run_id, attempt);
      const r = await call(payload.decision_url, decision);
      if (!(r.status === 409 && r.json.error === "resource_conflict")) return;
    }
    return;
  }
  const { json: cx } = await call(payload.context_url);
  await call(payload.decision_url, responseDecision(cx, payload.run_id));
}

export function bookingDecision(cx: any, runId: string, attempt: number) {
  const pick = cx.candidates?.[0];
  if (!pick) {
    const alt = cx.alternatives?.[0] ?? null;
    const busy = [...cx.eligible_resources.crews, ...cx.eligible_resources.apparatus].filter((r: any) => !r.free_for_window).map((r: any) => `${r.name} (reserved ${r.conflicts.map((x: any) => x.ref).join(", ")})`);
    return {
      idempotency_key: `${runId}:review`,
      outcome: "needs_review",
      reason: `No qualified crew and ${cx.service_rules.apparatus_kind} pair is free for the full window. Busy: ${busy.join("; ") || "none"}.`,
      alternative: alt,
    };
  }
  const crew = cx.eligible_resources.crews.find((c: any) => c.id === pick.crew_id);
  const app = cx.eligible_resources.apparatus.find((a: any) => a.id === pick.apparatus_id);
  return {
    idempotency_key: `${runId}:attempt-${attempt}`,
    outcome: "confirm",
    crew_id: pick.crew_id,
    apparatus_id: pick.apparatus_id,
    rationale: `${crew.name} holds ${cx.service_rules.crew_must_hold_cert} and ${app.name} is a free ${cx.service_rules.apparatus_kind} for the full ${cx.request.service.name.toLowerCase()} window.`,
  };
}

export function responseDecision(cx: any, runId: string) {
  const base = cx.expected_base_revision;
  const feat = cx.site_features.find((f: any) => f.id === cx.trigger.location_feature_id);
  if (!feat) return { idempotency_key: `${runId}:review`, base_revision: base, outcome: "needs_review", reason: `Reported location "${cx.trigger.location_text}" does not match one site feature.` };
  const gate = cx.site_features.find((f: any) => f.kind === "access");
  const facts = [
    { field: "location", label: "Location", value: `${feat.label} · ${feat.notes}`, source_ids: [cx.trigger.source_report_id, feat.id] },
    { field: "nature", label: "Reported", value: cx.trigger.description, source_ids: [cx.trigger.source_report_id] },
    { field: "access", label: "Access", value: gate ? `${gate.label} · ${gate.notes}` : "No access point on file", source_ids: [gate?.id ?? cx.site.id] },
    { field: "hazards", label: "Site hazards", value: cx.site.hazards, source_ids: [cx.site.id] },
  ];
  if (cx.trigger.kind === "correction" && cx.assignment) {
    const unit = cx.units.find((u: any) => u.id === cx.assignment.unit_id);
    return {
      idempotency_key: `${runId}:revise`,
      base_revision: base,
      outcome: "revise",
      unit_id: cx.assignment.unit_id,
      location_feature_id: feat.id,
      summary: `Smoke at ${feat.label}, ${cx.site.name}. ${unit?.name ?? "Unit"} retained; enter via ${gate?.label ?? "main access"}.`,
      facts,
      changed_fields: ["location", "nature"],
      rationale: `Correction ${cx.trigger.source_report_id} moves the location to ${feat.label}. Same site and access route, so ${unit?.name ?? "the assigned unit"} stays on the call.`,
    };
  }
  const eligible = cx.units.filter((u: any) => u.eligible).sort((a: any, b: any) => a.eta_minutes - b.eta_minutes);
  if (!eligible.length) return { idempotency_key: `${runId}:review`, base_revision: base, outcome: "needs_review", reason: "No eligible unit is available." };
  const pick = eligible[0];
  const skipped = cx.units.filter((u: any) => !u.eligible).map((u: any) => `${u.name} is ${u.status} (${u.ineligible_reason})`);
  return {
    idempotency_key: `${runId}:assign`,
    base_revision: base,
    outcome: "assign",
    unit_id: pick.id,
    location_feature_id: feat.id,
    summary: `Smoke at ${feat.label}, ${cx.site.name}. Enter via ${gate?.label ?? "main access"}.`,
    facts,
    rationale: `${skipped.join("; ")}. ${pick.name} is available, ${pick.distance_km} km out, ETA ${pick.eta_minutes} min.`,
  };
}
