import type { Ctx } from "../context.ts";
import type { Row } from "../db.ts";
import { HttpError, hmac, log, newId, newToken, nowIso, parseJson, safeEqual } from "../util.ts";
import { BOOKING_ROUTINE, RESPONSE_ROUTINE } from "./routines.ts";

export type RunKind = "booking" | "response";
export const OPEN_STATUSES = ["queued", "accepted"];
const MAX_AUTO_ATTEMPTS = 2;
const TOKEN_TTL_MS = 6 * 60 * 60 * 1000;

export function runToken(ctx: Ctx, run: { id: string; token_nonce: string }) {
  return hmac(ctx.cfg.sessionSecret, `run:${run.id}:${run.token_nonce}`);
}

export function addRunEvent(ctx: Ctx, runId: string, type: string, detail: Record<string, unknown> = {}) {
  ctx.db.run("INSERT INTO run_events (run_id, type, detail, created_at) VALUES (?,?,?,?)", runId, type, JSON.stringify(detail), nowIso());
}

/** Create a queued run inside the caller's transaction. Delivery happens in the worker (outbox). */
export function createRun(
  ctx: Ctx,
  input: { kind: RunKind; subjectId: string; customerId: string; sourceReportId?: string | null; baseRevision?: number | null; requestLogId: string },
) {
  const id = newId("run");
  const t = nowIso();
  ctx.db.run(
    `INSERT INTO workflow_runs (id, kind, subject_id, source_report_id, customer_id, status, delivery_state, bot, token_nonce,
      base_revision, created_at, updated_at, next_attempt_at, request_log_id)
     VALUES (?,?,?,?,?, 'queued', 'pending', ?, ?, ?, ?, ?, ?, ?)`,
    id, input.kind, input.subjectId, input.sourceReportId ?? null, input.customerId,
    ctx.cfg.botMode === "grok" ? "grok" : "fixture", newToken(), input.baseRevision ?? null, t, t, t, input.requestLogId,
  );
  addRunEvent(ctx, id, "created", { subject: input.subjectId });
  return id;
}

export function getRun(ctx: Ctx, id: string) {
  return ctx.db.get("SELECT * FROM workflow_runs WHERE id = ?", id);
}

export function isOverdue(ctx: Ctx, run: Row) {
  return run.status === "accepted" && Date.now() - Date.parse(run.accepted_at ?? run.updated_at) > ctx.cfg.runOverdueSeconds * 1000;
}

export function runSummary(ctx: Ctx, run: Row | undefined) {
  if (!run) return null;
  const events = ctx.db.all("SELECT type, detail, created_at FROM run_events WHERE run_id = ? ORDER BY id", run.id);
  return {
    id: run.id,
    kind: run.kind,
    status: run.status,
    delivery_state: run.delivery_state,
    bot: run.bot,
    attempts: run.attempts,
    last_error: run.last_error,
    overdue: isOverdue(ctx, run),
    created_at: run.created_at,
    accepted_at: run.accepted_at,
    closed_at: run.closed_at,
    outcome: parseJson(run.outcome, null),
    events: events.map((e) => ({ type: e.type, detail: parseJson(e.detail, {}), at: e.created_at })),
  };
}

export function closeRun(ctx: Ctx, runId: string, status: "succeeded" | "needs_review" | "failed", outcome: Record<string, unknown>) {
  const t = nowIso();
  ctx.db.run("UPDATE workflow_runs SET status = ?, outcome = ?, closed_at = ?, updated_at = ? WHERE id = ?", status, JSON.stringify(outcome), t, t, runId);
  addRunEvent(ctx, runId, status, outcome);
}

/** Verify a run-scoped bearer credential. */
export function authenticateRun(ctx: Ctx, runId: string, authHeader: string | undefined) {
  const run = getRun(ctx, runId);
  const token = authHeader?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
  if (!run || !token || !safeEqual(token, runToken(ctx, run))) throw new HttpError(401, "invalid_run_token", "Run credential is missing or invalid for this run");
  if (Date.now() - Date.parse(run.created_at) > TOKEN_TTL_MS) throw new HttpError(401, "run_token_expired", "Run credential expired");
  return run;
}

/** Re-queue a failed or overdue run. The same run ID (and idempotency scope) is reused. */
export function retryRun(ctx: Ctx, runId: string, actor: string) {
  return ctx.db.tx(() => {
    const run = getRun(ctx, runId);
    if (!run) throw new HttpError(404, "not_found", "Run not found");
    const retryable = run.status === "failed" || isOverdue(ctx, run) || run.delivery_state === "failed";
    if (!retryable) throw new HttpError(409, "not_retryable", `Run is ${run.status}; only failed or overdue runs can be retried`);
    const t = nowIso();
    ctx.db.run(
      `UPDATE workflow_runs SET status = 'queued', delivery_state = 'pending', last_error = NULL, attempts = 0,
        next_attempt_at = ?, closed_at = NULL, outcome = NULL, updated_at = ? WHERE id = ?`,
      t, t, runId,
    );
    if (run.kind === "booking") {
      ctx.db.run("UPDATE coverage_requests SET status = 'pending', updated_at = ? WHERE id = ? AND status IN ('failed','pending')", t, run.subject_id);
    }
    addRunEvent(ctx, runId, "retry_requested", { actor });
    ctx.kick();
    return getRun(ctx, runId)!;
  });
}

function onDeliveryFailed(ctx: Ctx, run: Row, error: string) {
  const attempts = run.attempts + 1;
  const t = nowIso();
  if (attempts < MAX_AUTO_ATTEMPTS) {
    ctx.db.run(
      "UPDATE workflow_runs SET attempts = ?, last_error = ?, next_attempt_at = ?, updated_at = ? WHERE id = ?",
      attempts, error, new Date(Date.now() + 1500).toISOString(), t, run.id,
    );
    addRunEvent(ctx, run.id, "webhook_failed", { attempt: attempts, error, will_retry: true });
    return;
  }
  ctx.db.tx(() => {
    ctx.db.run(
      "UPDATE workflow_runs SET attempts = ?, last_error = ?, delivery_state = 'failed', status = 'failed', closed_at = ?, updated_at = ? WHERE id = ?",
      attempts, error, t, t, run.id,
    );
    addRunEvent(ctx, run.id, "webhook_failed", { attempt: attempts, error, will_retry: false });
    if (run.kind === "booking") {
      ctx.db.run("UPDATE coverage_requests SET status = 'failed', updated_at = ? WHERE id = ? AND status = 'pending'", t, run.subject_id);
    } else {
      ctx.db.run(
        "INSERT INTO timeline (incident_id, kind, title, detail, actor, created_at) VALUES (?, 'bot', ?, ?, 'system', ?)",
        run.subject_id, "Response automation failed to start", JSON.stringify({ run_id: run.id, error }), t,
      );
    }
  });
}

function takeFlag(ctx: Ctx, key: string) {
  const row = ctx.db.get("SELECT value FROM sim_flags WHERE key = ?", key);
  if (row?.value === "1") {
    ctx.db.run("DELETE FROM sim_flags WHERE key = ?", key);
    return true;
  }
  return false;
}

export function webhookPayload(ctx: Ctx, run: Row) {
  const base = ctx.cfg.publicBaseUrl;
  let event = "coverage.requested";
  if (run.kind === "response") {
    const sr = run.source_report_id ? ctx.db.get("SELECT kind FROM source_reports WHERE id = ?", run.source_report_id) : null;
    event = sr?.kind === "correction" ? "incident.corrected" : "incident.reported";
  }
  return {
    event,
    run_id: run.id,
    record_id: run.subject_id,
    record_type: run.kind === "booking" ? "coverage_request" : "incident",
    source_report_id: run.source_report_id ?? undefined,
    attempt: run.attempts + 1,
    context_url: `${base}/api/bot/runs/${run.id}/context`,
    decision_url: `${base}/api/bot/runs/${run.id}/decision`,
    auth_header: `Authorization: Bearer ${runToken(ctx, run)}`,
    instructions: run.kind === "booking" ? BOOKING_ROUTINE : RESPONSE_ROUTINE,
    simulation_notice: "Synthetic demo data. Apparatus, telemetry and CAD are simulated. No real dispatch.",
  };
}

const inFlight = new Set<string>();

/** Deliver due webhooks. Webhook acceptance only changes delivery state; a valid callback closes the run. */
export async function deliverDueRuns(ctx: Ctx) {
  const due = ctx.db.all(
    "SELECT * FROM workflow_runs WHERE delivery_state = 'pending' AND status = 'queued' AND next_attempt_at <= ? ORDER BY created_at LIMIT 5",
    nowIso(),
  );
  await Promise.all(
    due.map(async (run) => {
      if (inFlight.has(run.id)) return;
      inFlight.add(run.id);
      try {
        await deliver(ctx, run);
      } finally {
        inFlight.delete(run.id);
      }
    }),
  );
}

async function deliver(ctx: Ctx, run: Row) {
  const target = run.kind === "booking" ? ctx.cfg.booking : ctx.cfg.response;
  const logFields = { run_id: run.id, kind: run.kind, request_id: run.request_log_id, bot: run.bot };
  if (takeFlag(ctx, `fail_webhook_${run.kind}`)) {
    log("warn", "webhook.simulated_failure", logFields);
    // Simulated failures skip the automatic second attempt so the retry state is visible.
    onDeliveryFailed(ctx, { ...run, attempts: MAX_AUTO_ATTEMPTS - 1 }, "Simulated webhook failure (HTTP 503) · simulation control");
    return;
  }
  if (!target.url || !target.key) {
    const name = run.kind === "booking" ? "GROK_BOOKING_WEBHOOK_URL / GROK_BOOKING_WEBHOOK_KEY" : "GROK_RESPONSE_WEBHOOK_URL / GROK_RESPONSE_WEBHOOK_KEY";
    onDeliveryFailed(ctx, { ...run, attempts: MAX_AUTO_ATTEMPTS - 1 }, `Webhook not configured: set ${name}`);
    return;
  }
  addRunEvent(ctx, run.id, "webhook_sent", { attempt: run.attempts + 1, bot: run.bot });
  try {
    const res = await fetch(target.url, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${target.key}`, "x-request-id": run.request_log_id },
      body: JSON.stringify(webhookPayload(ctx, run)),
      signal: AbortSignal.timeout(10000),
    });
    if (res.status >= 200 && res.status < 300) {
      const t = nowIso();
      ctx.db.run(
        `UPDATE workflow_runs SET delivery_state = 'delivered', attempts = attempts + 1, last_error = NULL,
          status = CASE WHEN status = 'queued' THEN 'accepted' ELSE status END, accepted_at = ?, updated_at = ? WHERE id = ?`,
        t, t, run.id,
      );
      addRunEvent(ctx, run.id, "accepted", { http_status: res.status });
      log("info", "webhook.accepted", { ...logFields, http_status: res.status });
    } else {
      log("warn", "webhook.rejected", { ...logFields, http_status: res.status });
      onDeliveryFailed(ctx, run, `Webhook returned HTTP ${res.status}`);
    }
  } catch (e) {
    const msg = (e as Error).name === "TimeoutError" ? "Webhook timed out after 10 s" : `Webhook unreachable: ${(e as Error).message}`;
    log("warn", "webhook.error", { ...logFields, error: msg });
    onDeliveryFailed(ctx, run, msg);
  }
}

export interface DecisionResult {
  status: number;
  body: Record<string, unknown>;
}

/**
 * Apply a bot decision exactly once per (run, idempotency key).
 * The domain commit runs in a savepoint; errors are recorded so replays of the same key return the same answer.
 */
export function applyDecision(
  ctx: Ctx,
  runId: string,
  idempotencyKey: string,
  body: Record<string, any>,
  commit: (run: Row) => Record<string, unknown>,
): DecisionResult {
  if (!idempotencyKey || idempotencyKey.length > 200) throw new HttpError(400, "idempotency_key_required", "Provide an idempotency_key (body) or Idempotency-Key header");
  return ctx.db.tx(() => {
    const prior = ctx.db.get("SELECT http_status, result FROM decisions WHERE run_id = ? AND idempotency_key = ?", runId, idempotencyKey);
    if (prior) {
      addRunEvent(ctx, runId, "duplicate_callback_ignored", { idempotency_key: idempotencyKey });
      return { status: prior.http_status, body: { ...parseJson(prior.result, {}), replayed: true } };
    }
    const run = getRun(ctx, runId)!;
    if (!OPEN_STATUSES.includes(run.status)) {
      addRunEvent(ctx, runId, "late_callback_rejected", { idempotency_key: idempotencyKey, run_status: run.status });
      return {
        status: 409,
        body: { ok: false, error: "run_closed", message: `Run already ${run.status}. A new decision cannot change it.`, run_status: run.status },
      };
    }
    addRunEvent(ctx, runId, "decision_received", { outcome: body.outcome, idempotency_key: idempotencyKey });
    let result: DecisionResult;
    try {
      const committed = ctx.db.tx(() => commit(run));
      result = { status: 200, body: { ok: true, ...committed } };
    } catch (e) {
      if (!(e instanceof HttpError)) throw e;
      result = { status: e.status, body: { ok: false, error: e.code, message: e.message, ...(e.extra ?? {}) } };
      const closeAs = e.extra?.close_run as "needs_review" | "failed" | undefined;
      if (closeAs) {
        closeRun(ctx, runId, closeAs, { error: e.code, message: e.message });
        if (e.extra?.on_close) (e.extra.on_close as () => void)();
      } else {
        addRunEvent(ctx, runId, "decision_rejected", { error: e.code, message: e.message });
      }
      delete result.body.close_run;
      delete result.body.on_close;
    }
    ctx.db.run(
      "INSERT INTO decisions (id, run_id, idempotency_key, body, http_status, result, created_at) VALUES (?,?,?,?,?,?,?)",
      newId("dec"), runId, idempotencyKey, JSON.stringify(body), result.status, JSON.stringify(result.body), nowIso(),
    );
    return result;
  });
}
