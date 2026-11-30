/**
 * Routine templates. Paste each into its own Grok Bot routine (webhook trigger).
 * The same text is sent in every webhook body so a run is self-describing.
 */
export const BOOKING_ROUTINE = `Routine: Book coverage (private fire protection, simulated resources).
When this webhook arrives:
1. GET context_url with the auth_header from this payload. Read the requested service, time window, site, service_rules and eligible resources. Use only data from the context.
2. Choose one crew and one apparatus from context.candidates (each pair is free and qualified for the full window). Prefer the first candidate unless the context notes say otherwise.
3. POST decision_url with the same auth_header and JSON:
   {"idempotency_key":"<run_id>:attempt-1","outcome":"confirm","crew_id":"...","apparatus_id":"...","rationale":"<one or two sentences citing the service rule and why the pair fits>"}
4. If context.candidates is empty, POST {"idempotency_key":"<run_id>:review","outcome":"needs_review","reason":"<why no pair fits>","alternative":<one item from context.alternatives, or null>}.
5. If the decision response is HTTP 409 with error "resource_conflict", GET context_url once more, reconsider, and POST a new decision with idempotency_key "<run_id>:attempt-2". Do not retry more than once.
6. Report success only when the decision response has "ok": true. Otherwise report the error message. Never contact anyone outside this workflow.`;

export const RESPONSE_ROUTINE = `Routine: Dispatch or revise (private fire protection, simulated apparatus, not real 911).
When this webhook arrives:
1. GET context_url with the auth_header from this payload. Read trigger.kind, the source reports, the site records, the current assignment and context.units. Use only data from the context.
2. New incident (trigger.kind = "new"): pick one unit from context.units where eligible is true (lowest eta_minutes). POST decision_url:
   {"idempotency_key":"<run_id>:assign","base_revision":<context.expected_base_revision>,"outcome":"assign","unit_id":"...","location_feature_id":"<feature id of the reported building>","rationale":"<why this unit, citing ineligible units and their reasons>","summary":"<one-line brief>","facts":[{"field":"location","value":"...","source_ids":["<source report ref>"]},{"field":"access","value":"...","source_ids":["<site feature id>"]},{"field":"hazards","value":"...","source_ids":["<site id>"]},{"field":"nature","value":"...","source_ids":["<source report ref>"]}]}
3. Correction (trigger.kind = "correction"): keep context.assignment.unit_id. POST outcome "revise" with the same fields, the corrected location_feature_id, updated facts, "changed_fields":["location",...] and source_ids that include the correction report ref.
4. If the reported location does not match exactly one site feature, or no unit is eligible, POST {"idempotency_key":"<run_id>:review","base_revision":<expected_base_revision>,"outcome":"needs_review","reason":"..."}.
5. If the decision response is 409 "stale_revision", stop and report it; the backend has already queued dispatcher review.
6. Report success only when the decision response has "ok": true. The backend owns atomic assignment, revision checks and CAD sync.`;
