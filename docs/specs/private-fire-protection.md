# Private fire protection dispatch

Competition handoff · 5–7 PM ET, November 30, 2026

## Product

A private contractor sells scheduled fire watch and apparatus standby to industrial sites and construction projects. A site manager books coverage and reports incidents at a covered site. Dispatchers and crews use a shared operations board to manage staffing, simulated engine dispatch, and responder updates. Grok Bot runs booking and response coordination as two webhook-triggered routines.

This supersedes the earlier public-dispatch concept for the competition. Use fictional sites, simulated engine locations, and a CAD simulator. Create all competition code in Cursor after kickoff. Demo submissions consist of a short video of both workflows and a writeup of bot templates and architecture.

## Customer app

- Request coverage with a site, service, start/end, and access notes. Show request receipt, pending automation, and booking outcome with the assigned coverage window.
- On a confirmed booking, report smoke at a named building or gate. Show the incident reference and response status. Provide a correction form for the same incident.
- Show a clear retry or review state if automation fails. Customer routes expose records for the current demo customer only.

## Employee app

- Operations board shows upcoming shifts, available and assigned apparatus, incidents, and per-workflow run progress.
- Fleet map shows simulated locations, timestamps, assignment state, and selected unit. Mark stale telemetry. Support a fictional site plan with two building markers and an access point.
- Crew view shows the active assignment, source-labeled facts, published revision, changed fields, and one acknowledgment action per revision. Crew can mark en route and on scene.
- Incident timeline records source reports, bot decisions, revisions, acknowledgments, and CAD sync. Optional EMS handoff collects reported and observed facts for clinician review.

## Routine 1 · Coverage booking

1. Customer backend validates input, writes a pending coverage request, creates a workflow run, and calls the booking webhook with its run ID and request ID.
2. Grok Bot reads the request, service rules, and eligible resources using the run-scoped context endpoint. It selects a crew and apparatus for the requested slot or records an exception with an alternative when available.
3. Bot submits its decision. The backend checks that the slot and capacity still match and reserves both resources in one transaction. On a conflict the bot can refresh and retry with an updated decision. End in confirmed or needs review.
4. Customer sees the result. Employee board displays the staffed shift. Duplicate requests or callback retries create at most one reservation for the same run.

## Routine 2 · Dispatch and revised briefing

1. Customer backend validates that the site has confirmed coverage, creates an incident or attaches a correction to the existing incident, then triggers the response webhook.
2. Grok Bot reads the source report, active assignment if any, and dispatchable units. For a new simulated incident it selects an eligible available unit and submits an assignment and brief with source references. For a correction it retains the current assignment and proposes a new brief revision. Ambiguous locations or no eligible unit produce a dispatch review item.
3. The backend validates the decision and writes the assignment plus revision atomically. The responder sees the new assignment or changed location. Update the same external CAD record through the simulator. Failed sync shows pending or retry without rolling back the responder brief.
4. Crew acknowledges the published revision and updates its status. Status is visible to the dispatcher and customer and can round-trip through the CAD simulator. A prior acknowledgment never clears the latest revision.

## Architecture and state

Use one repository and one HTTPS deployment with two app surfaces and separate backend route groups. Use a shared persistent database with transactional constraints. For the short build, polling can deliver cross-session updates. Keep browser traffic away from bot credentials.

- Roles: seeded site manager, dispatcher, and crew. Use role-scoped sessions or signed demo links. Check permissions server-side. Scope the bot to workflow context and decision endpoints.
- Core records: sites, coverage requests, reservations, units, location samples, incidents, source reports, brief revisions, acknowledgments, CAD sync records, and workflow runs.
- Run state: queued, accepted, succeeded, needs review, failed. Webhook acceptance updates delivery state only. A valid callback closes the run. Persist an idempotency key for each event and reject stale decisions against a newer incident revision.
- Fleet simulation: upload or replay timestamped samples. Show coordinate source and freshness. A status update and a GPS sample are independent events.
- CAD simulator: maintain its own incident ID and status. Use idempotent upsert keyed by app incident ID, revision numbers for updates, authenticated inbound status, and distinct sync state in the employee UI.
- Scope: automatic assignments operate on simulated apparatus. Production CAD needs an authorized vendor environment. Clinical support in the demo is a sourced handoff and explicit clinician review, with any real clinical rules subject to agency approval. Live 911, real apparatus control, and real patient data are outside the demo environment.

## Acceptance checks

1. **Booking.** A submitted request goes through a real Grok Bot webhook and callback, confirms one staffed shift, and appears in both apps.
2. **Booking exception.** A second, overlapping request cannot reserve the same crew or vehicle. The customer sees needs review or an available alternative.
3. **Assignment.** Reporting smoke at Building 2 starts a separate real Grok Bot routine. Engine 1 is busy, Engine 2 is eligible, and the responder board shows Engine 2 assigned with its briefing.
4. **Fleet and status.** Engine 2 changes position across at least two samples, displays last update time, and transitions from assigned to en route to on scene. Customer status follows the crew update.
5. **Correction.** Building 2 → Building 3 creates revision 2 on the existing incident, retains Engine 2, and keeps the new revision pending if the crew acknowledged only revision 1.
6. **CAD.** The simulator retains one external ID from create through correction, shows revision 2, and returns an on-scene event reflected in the employee app.
7. **Failure and retry.** Simulated webhook failure surfaces a retry state. Repeating a success callback creates no second booking, assignment, or revision. A delayed callback cannot overwrite a newer brief.
8. **Usability.** A customer can book and report from the customer app, a crew can acknowledge the latest revision from a phone-width view, and every visible control performs its labeled action.
9. **Submission.** The video shows both real Bot runs driving visible state changes. The writeup contains the two routine templates, app boundaries, webhook and callback flow, and the simulated components.

## Demo order

Book overnight coverage at the fictional warehouse and show the staffed shift. Report smoke at Building 2. Show why Grok Bot placed Engine 2 on the call. Watch it move on the map. Correct the location to Building 3, show the revised brief and CAD sync, acknowledge the correction, and mark the unit on scene.

## Build priorities

Prove one real webhook-to-callback loop first. Finish both vertical workflows before adding telemetry, CAD, and briefing depth. Add EMS handoff and optional voice intake after the main demo works. Preserve the last 25 minutes for two fresh demo runs, recording, and the writeup.

- [Grok Bot routines and webhook authentication](https://docs.x.ai/grok-bot/skills-routines-and-automations)
- [National 911 Program on CAD interoperability](https://www.911.gov/projects/cad-interoperability/)
