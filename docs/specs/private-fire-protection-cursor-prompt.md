# Paste into Cursor Agent after kickoff

Build a competition-ready private fire protection service in this fresh Cursor project. Grok Bot is the dispatcher and booking coordinator. The competition runs 5–7 PM ET. All competition code must be written in Cursor after kickoff. Read `docs/specs/private-fire-protection.md` if present. The requirements below stand alone.

## Required product

Create two working app surfaces with separate frontend and backend route groups backed by a shared database. Use a stack you can deploy quickly to a Grok Bot-reachable HTTPS URL. Prefer a single deployment. Use persistent state, scoped role access, and polling for cross-session updates if that is the fastest reliable option.

1. Customer app. A site manager requests overnight fire coverage, sees booking status, reports a simulated incident against confirmed coverage, corrects its location, and sees response status.
2. Employee app. A dispatcher sees coverage jobs, incident workflow progress, assignment rationale, fleet positions, and CAD sync. An assigned crew opens a phone-friendly responder briefing, acknowledges its revision, and sets en-route or on-scene status.

Seed a fictional warehouse with Buildings 2 and 3. Use synthetic users, rigs, and source reports. The live demo uses a busy Engine 1 and an eligible Engine 2. Keep the fixture repeatable.

## Real sponsor integration

Create two separate Grok Bot webhook routines. On app submission, persist a run and send an authenticated POST with the run ID and record ID to its configured routine webhook. The webhook response means accepted. Display pending until callback, with a recovery state for a failed or overdue run. Bot must call a context endpoint, make a decision, and POST it back. The application validates and commits the result. Use a run-scoped credential, server-side secrets, idempotent writes, and explicit handling of stale revisions. Include request IDs in logs and keep credentials out of logs. Verify from the deployed app and the Bot run history. Keep any fixture runner visibly labeled as simulation.

### Routine template 1 · Book coverage

When the booking webhook arrives, get the run context. Read the requested service, time window, site, and eligible resources. Choose a crew and apparatus that meet requirements for the full window. Return resource IDs and a short rationale through the provided decision endpoint. If no valid combination exists, return needs review with the reason and an alternative from the given data when available. If the backend reports a scheduling conflict, refresh once and reconsider. Report success only after the backend confirms the change.

### Routine template 2 · Dispatch or revise

When the response webhook arrives, get the run context. For a new incident, read the reported building, resource needs for the simulated scenario, and available units. Select an eligible unit from those offered. Return its ID, a short reason, and a briefing with references to supplied reports and site records. For a correction, keep the current unit and return the changed fields and source IDs for a new revision. If location is ambiguous or resources are unavailable, return needs review. The backend owns atomic assignment, version checks, and CAD sync. Report success only after the backend confirms the change.

## Build in this order

1. Scaffold the two app surfaces and the database. Prove one live webhook and authenticated callback changes a record deployed over HTTPS. If setup needs credentials, document the exact environment variable names in an example file, keep working on the app, and clearly identify which live check is waiting.
2. Finish booking end to end. Show the confirmed shift in the employee app and enforce resource conflicts transactionally.
3. Finish incident response end to end. Assign Engine 2 while Engine 1 is busy. Publish a source-linked brief. Process Building 2 → Building 3 as a correction to the same incident. Store acknowledgments per unit and revision.
4. Add timestamped engine telemetry replay, freshness, a site map, and responder status. Add a distinct CAD simulator with a stable external incident ID, outbound upsert, and inbound status. Show sync pending and retry in the ops view. Run optional EMS handoff as a sourced observation and clinician review panel using fictional data. Keep voice intake optional.
5. Exercise both real workflows in separate customer and employee sessions. Check duplicate callbacks, conflicting reservations, stale callbacks, and a responder returning after a correction. Remove or finish dead controls. Document setup, integration verification, routine templates, and architecture. Record both real workflows for submission.

## Definition of done

A venue books overnight coverage and the staffed shift appears in the employee app. A later Building 2 report makes Grok Bot assign Engine 2, which moves on the map. The site corrects the report to Building 3. The same incident and CAD ID receive the new revision, the responder acknowledges it, and on-scene status appears in both apps. The demo clearly labels simulated apparatus, telemetry, and CAD. Deliver the app, runnable setup steps, and the architecture and routine writeup. Reserve time for the team to capture the two-workflow video and submit it.
