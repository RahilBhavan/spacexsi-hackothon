# Architecture and routine writeup

Firebreak is one repository and one Node process, served over a single origin. It has two app surfaces and separate backend route groups that share one SQLite database with transactional writes. The CAD simulator is a separate system in the same process: it has its own SQLite file, its own credentials and its own routes. Cross-session updates use polling every 1.5 s.

```
Browser (customer)      Browser (dispatcher / crew)        Grok Bot routines (or local fixture bot)
      │                         │                                   ▲            │
 /api/customer/*          /api/ops/*                      webhook POST     GET context / POST decision
 (site_manager)       (dispatcher, crew)                  (Bearer routine key)  (Bearer run token)
      │                         │                                   │            ▼
      └────────────┬────────────┘                          worker ──┘     /api/bot/runs/:id/*
                   ▼                                         ▲
            app.db (SQLite, WAL)  ◀── outbox rows ───────────┘
                   │  cad_sync outbox ──▶ /cad-sim/api/incidents/upsert ──▶ cad-sim.db
                   ◀── HMAC-signed status ── /api/integrations/cad/events ◀── CAD console
```

## App boundaries

| Surface | Route group | Who | Notes |
|---|---|---|---|
| Customer app `/customer` | `/api/customer/*` | `site_manager` session | Every query is filtered by the session's `customer_id`. Lee Park (a second customer) cannot see or act on Northgate records. |
| Ops board `/ops`, fleet `/ops/fleet`, incident `/ops/incidents/:id` | `/api/ops/*` | `dispatcher` | Board, fleet, incident detail, retries, CAD retry, EMS review, simulation controls. |
| Crew view `/crew` | `/api/ops/crew/*` | `crew` session bound to one unit | Sees only incidents assigned to its unit. Acknowledges, sets status, adds EMS observations. |
| Bot endpoints | `/api/bot/runs/:id/context`, `/decision` | run-scoped bearer token | No cookies. A token works only for its own run. |
| CAD simulator `/cad-sim` | `/cad-sim/api/*` | `x-cad-key` for the app's upsert; dispatcher session for the console | Separate DB file. Never reads app tables. |
| Inbound CAD | `/api/integrations/cad/events` | HMAC (`CAD_INBOUND_SECRET`) over `timestamp.body`, 5-minute window | Deduplicated by `event_id`. |
| Fixture bot | `/fixture-bot/*` | fixture key | Mounted only when `BOT_MODE=fixture`. Labelled as simulation everywhere. |

Sessions come from HMAC-signed demo links (`/auth/demo?u=…&exp=…&sig=…`) and become an httpOnly, SameSite=Lax cookie. Every route checks the role on the server. Bot credentials never reach the browser: routine keys stay in server env, and run tokens are derived server-side as `HMAC(SESSION_SECRET, run:<id>:<nonce>)` and never stored in plaintext.

## Core records

`sites`, `site_features` (Building 2, Building 3, Gate A), `services`, `crews`, `apparatus`, `coverage_requests`, `reservations` (unique per request **and** per run), `incidents`, `source_reports`, `brief_revisions` (unique `(incident, revision)` and unique `run_id`), `acknowledgments` (unique `(incident, unit, revision)`), `unit_status_events`, `location_samples` (unique `(unit, recorded_at)`), `telemetry_replays`, `workflow_runs`, `run_events`, `decisions` (unique `(run, idempotency_key)`), `cad_sync` (outbox), `timeline`, `ems_handoffs`. The CAD simulator owns `cad_incidents` (unique `app_incident_id`) and `cad_events`.

## Webhook and callback flow

1. **Submit.** In one transaction, the customer route validates input, writes the request or incident and source report, and inserts a `workflow_runs` row (`status=queued`, `delivery_state=pending`). A client-generated `client_key` makes double submits return the original record.
2. **Deliver (outbox worker).** It POSTs to the routine URL with `Authorization: Bearer <routine key>` and this body:

   ```json
   {
     "event": "coverage.requested | incident.reported | incident.corrected",
     "run_id": "run_…", "record_id": "req_… | inc_…", "record_type": "coverage_request | incident",
     "attempt": 1,
     "context_url": "https://…/api/bot/runs/run_…/context",
     "decision_url": "https://…/api/bot/runs/run_…/decision",
     "auth_header": "Authorization: Bearer <run token>",
     "instructions": "<routine template>",
     "simulation_notice": "Synthetic demo data…"
   }
   ```

   A 2xx response moves the run to `accepted` and changes only delivery state. Grok documents 200 as "accepted and started a run, not finished". A non-2xx response or a timeout gets one automatic re-delivery, then the run becomes `failed` with the error shown in both apps and a **Retry** action. Retry re-queues the **same** run ID. A run in `accepted` with no callback after `RUN_OVERDUE_SECONDS` is flagged *overdue* and is also retryable.
3. **Context.** `GET context_url`. For booking it returns the request, service rules, each crew and apparatus with its conflicts, `candidates` (pairs free for the full window) and `alternatives`. For response it returns the trigger (`new` or `correction`), `expected_base_revision`, source reports, site features, the current assignment and brief, and the dispatchable units with eligibility, reason, last fix, distance and ETA.
4. **Decision.** `POST decision_url` with an `idempotency_key`, in the body or an `Idempotency-Key` header. The backend applies it inside one serialized transaction (`BEGIN IMMEDIATE`) and records the result against `(run, idempotency_key)`:
   - A repeat of the same key returns the stored answer with `replayed: true`. Nothing is written twice.
   - A decision for a closed run returns `409 run_closed`. This is how a delayed callback is stopped.
   - Booking `confirm` re-checks capacity and inserts the reservation in the same transaction. On overlap it returns `409 resource_conflict` and the run stays open, so the bot can refresh context and send a new decision.
   - Response decisions must carry `base_revision`. If that is not the incident's current revision, the backend returns `409 stale_revision` and closes the run as `needs_review` with a timeline entry, so a stale callback never overwrites a newer brief.
   - `assign` claims the unit with `UPDATE … WHERE status='available'` and writes revision 1, the assignment, the status event, the CAD outbox row and the telemetry replay atomically. `revise` must keep the assigned unit, writes revision N+1 with server-computed changed fields, and queues CAD.
   - A valid callback closes the run: `succeeded`, or `needs_review` when the bot asks for review.
5. **CAD sync (outbox).** The worker upserts by app incident ID with the revision number. The simulator keeps one `CAD-26-…` ID, ignores older revisions and moves status forward only. If sync fails, `cad_sync` is marked `failed` with **Retry CAD sync**. The published brief is never rolled back.
6. **Crew.** Acknowledgement applies to `(unit, revision)`. Repeating a recorded acknowledgement is a no-op, and acknowledging a superseded revision that was never acknowledged returns 409. So a prior acknowledgement never clears the latest revision. Status changes are forward-only (`assigned → en_route → on_scene`), recorded as their own events, and pushed to CAD. Status can also arrive from CAD through the signed inbound route.

Run states: `queued → accepted → succeeded | needs_review | failed`. Every step is a `run_events` row, and those rows drive the run rail in both apps.

Logs are one JSON line per write request and per webhook or CAD event. They include `request_id` (propagated as `x-request-id` to the webhook) and record paths only, with no query strings, bodies or headers, so credentials do not reach logs.

## Routine templates

Paste each into its own Grok Bot routine with a webhook trigger. The same text is sent in every webhook body (`instructions`) so each run is self-describing. Source: `server/domain/routines.ts`.

### Routine 1 · Book coverage

```
Routine: Book coverage (private fire protection, simulated resources).
When this webhook arrives:
1. GET context_url with the auth_header from this payload. Read the requested service, time window, site, service_rules and eligible resources. Use only data from the context.
2. Choose one crew and one apparatus from context.candidates (each pair is free and qualified for the full window). Prefer the first candidate unless the context notes say otherwise.
3. POST decision_url with the same auth_header and JSON:
   {"idempotency_key":"<run_id>:attempt-1","outcome":"confirm","crew_id":"...","apparatus_id":"...","rationale":"<one or two sentences citing the service rule and why the pair fits>"}
4. If context.candidates is empty, POST {"idempotency_key":"<run_id>:review","outcome":"needs_review","reason":"<why no pair fits>","alternative":<one item from context.alternatives, or null>}.
5. If the decision response is HTTP 409 with error "resource_conflict", GET context_url once more, reconsider, and POST a new decision with idempotency_key "<run_id>:attempt-2". Do not retry more than once.
6. Report success only when the decision response has "ok": true. Otherwise report the error message. Never contact anyone outside this workflow.
```

### Routine 2 · Dispatch or revise

```
Routine: Dispatch or revise (private fire protection, simulated apparatus, not real 911).
When this webhook arrives:
1. GET context_url with the auth_header from this payload. Read trigger.kind, the source reports, the site records, the current assignment and context.units. Use only data from the context.
2. New incident (trigger.kind = "new"): pick one unit from context.units where eligible is true (lowest eta_minutes). POST decision_url:
   {"idempotency_key":"<run_id>:assign","base_revision":<context.expected_base_revision>,"outcome":"assign","unit_id":"...","location_feature_id":"<feature id of the reported building>","rationale":"<why this unit, citing ineligible units and their reasons>","summary":"<one-line brief>","facts":[{"field":"location","value":"...","source_ids":["<source report ref>"]},{"field":"access","value":"...","source_ids":["<site feature id>"]},{"field":"hazards","value":"...","source_ids":["<site id>"]},{"field":"nature","value":"...","source_ids":["<source report ref>"]}]}
3. Correction (trigger.kind = "correction"): keep context.assignment.unit_id. POST outcome "revise" with the same fields, the corrected location_feature_id, updated facts, "changed_fields":["location",...] and source_ids that include the correction report ref.
4. If the reported location does not match exactly one site feature, or no unit is eligible, POST {"idempotency_key":"<run_id>:review","base_revision":<expected_base_revision>,"outcome":"needs_review","reason":"..."}.
5. If the decision response is 409 "stale_revision", stop and report it; the backend has already queued dispatcher review.
6. Report success only when the decision response has "ok": true. The backend owns atomic assignment, revision checks and CAD sync.
```

## Simulated components

| Component | What is simulated | Where |
|---|---|---|
| Fixture bot | Stands in for both routines when `BOT_MODE=fixture`. It uses the same public contract: 200 on webhook, then GET context and POST decision over HTTP. Deterministic choices. | `server/routes/fixtureBot.ts` |
| Apparatus | Engine 1 (busy at Harbor Terminal), Engine 2 (available), Engine 3 and Watch 7 (booking only). | `server/seed.ts` |
| Telemetry | Station heartbeats every 20 s. Assignment starts a timestamped replay along the simulated road grid to Gate A. Engine 1's feed is deliberately dropped so it shows as stale. Samples can also be uploaded (JSON, deduplicated by timestamp). | `server/domain/telemetry.ts` |
| CAD | A separate store with its own IDs, idempotent upsert, revision ordering, an outage toggle, and HMAC-signed status events back to the app. | `server/routes/cadsim.ts` |
| Geography | A fictional coordinate frame, roads, river, stations and site plan. No map tiles or external requests. | `server/seed.ts`, `src/components/SiteMap.tsx` |
| EMS | Caller-reported and crew-observed facts plus an explicit clinician-review record. No clinical rules. | incident detail and crew view |
| Fault injection | Fail the next webhook (per routine), pause the fixture bot (overdue runs), replay a callback, send a delayed callback, CAD outage. | Ops board, incident, CAD simulator |

## Production boundaries

Production CAD needs an authorized vendor environment. Automatic assignment here applies only to simulated apparatus. Any real clinical rules would need agency approval. Live 911, real apparatus control and real patient data are out of scope. Multi-instance deployment would need a shared database such as Postgres and a single worker owner. SQLite with one process is the documented prototype constraint.
