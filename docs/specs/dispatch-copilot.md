# Dispatch copilot and responder briefing

Draft for review · November 30, 2026

A dispatcher can publish an evolving incident brief so responding crews receive the latest reviewed information while the caller is still on the line.

## Decisions

- Chosen scope. Build the dispatch copilot and responder briefing as two roles in one incident workflow.
- Assumed, November 30. Use a simulated fire response with fictional calls, floor plans, units, and hydrants. Demonstrate one full incident before expanding the scenario set.
- Assumed, November 30. Use browser-based Grok Voice for live audio and a deterministic transcript replay for rehearsals and failure recovery.
- Assumed, November 30. A dispatcher approves each release of information. Responders acknowledge specific updates and can submit field observations.

## Operator workflow

**Call taker and dispatcher.** Start a simulated call. Grok Voice supplies the audio interaction. The app keeps a timestamped transcript and proposes structured facts with the source utterance attached. The dispatcher can edit, accept, defer, or flag conflicting facts, preview the crew brief, and assign a simulated unit. New call details accumulate while the published brief stays available to crews.

**Responding crew.** Open the assignment on a phone. See the current brief, the newest material changes, and a building plan. Tap a tagged entrance to see whether it came from the plan, a caller report, or a crew observation. Acknowledge the specific revision and submit an observation that returns to the dispatcher for review.

**Supervisor or demo operator.** Replay the call and publication timeline. Compare when a fact was spoken, reviewed, published, and acknowledged. Switch between live audio and scripted playback using the same incident workflow.

## Product depth

- **Evidence and corrections.** Maintain a history of competing claims. Keep a dispatcher edit intact when speech extraction repeats an earlier value. Preserve the previous published value until the dispatcher publishes a correction.
- **Versioned delivery.** Store incidents, source utterances, proposed facts, review decisions, published revisions, and acknowledgments separately. Acknowledging revision 1 leaves revision 2 pending. Track acknowledgement independently for each assigned unit.
- **Building context.** Display a floor selector, entrances, stairs, hydrants from the scenario, and markers for reported conditions. Records expose their source and update time. Use the verified building selection to load the plan.
- **Continuity.** Persist the incident server-side. Use realtime delivery where available, recover from the last known revision after reconnect, and deduplicate retried publish and acknowledge actions. Keep manual entry available if voice disconnects.
- **Scenarios.** Start with a caller correcting an apartment number after dispatch. Add a conflicting second caller, an address with no matching floor plan, and a responder reconnecting during an update. Treat the scenarios as test cases and demo inputs.

## Boundaries

The hackathon environment uses synthetic data and simulated assignments. Live 911 telephony, computer-aided dispatch writes, automated unit dispatch, incident command decisions, building egress recommendations, medical procedures, and hospital destination selection are outside this build.

## Acceptance criteria

1. **AC-1.** In the dispatcher view, the scripted opening call produces the expected address, apartment, and reported hazard. Clicking each field opens the matching timestamped utterance. The unreported occupant count reads “Unknown.”
2. **AC-2.** From separate sessions, an assigned responder sees revision 1 after dispatcher publication. Updating a draft field in dispatch leaves the published responder view on revision 1 until release.
3. **AC-3.** After a caller says “3D” following “3B,” the dispatcher sees both quotes and the suggested change. Publishing revision 2 shows “3B → 3D” and the new reported entrance blockage without reloading the connected responder view.
4. **AC-4.** Acknowledging revision 1 leaves revision 2 pending. When two units are assigned, acknowledging revision 2 from one unit changes only that unit’s status in dispatch.
5. **AC-5.** On the responder map, selecting the west entrance displays the plan feature and the caller’s reported blockage with separate sources. An incident with no matching plan displays “Building plan unavailable” while keeping the brief visible.
6. **AC-6.** A crew observation appears as pending in dispatch. After dispatcher publication, assigned crews see it on the brief with its source and timestamp.
7. **AC-7.** Duplicate publish and acknowledge requests produce one revision and one acknowledgment per unit and revision. A responder who reconnects after publication receives the newest revision and the correct acknowledgement state.
8. **AC-8.** With live voice disconnected, a dispatcher can continue editing and publish a new revision. Scripted replay can run the same scenario from a fresh session.
9. **AC-9.** At a 390 CSS pixel viewport, the responder can open the newest revision, switch floors, and acknowledge the update with no horizontal page scroll.
10. **AC-10.** The replay shows the timestamp of the source utterance, first publication, correction publication, and acknowledgement. In a paired demo run, report time to a correct first brief plus missed and incorrect critical fields for manual and assisted entry. Treat the original 30-second estimate as an untested hypothesis.

## Build sequence

1. Deliver the complete correction-and-acknowledgment loop with scripted audio events, two sessions, and persistent revisions.
2. Connect live Grok Voice to the same workflow. Exercise mistaken extraction, competing reports, and voice disconnect.
3. Add floor-plan associations and crew observations, then verify on a phone-size screen.
4. Run the scripted scenarios and paired timing exercise, rehearse the two-screen demo, and record the observed results.

## Open questions

- When is the submission or live demo due, and is there a required sponsor integration beyond Grok Voice?
- Does the team have access to a dispatcher or responder who can review the scenario and wording?

## Sources

- [Grok browser voice example](https://docs.x.ai/cookbook/examples/voice-agent-web)
- [National 911 Program on CAD interoperability](https://www.911.gov/projects/cad-interoperability/)

## Change log

- November 30, 2026 — Selected the dispatch copilot and responder briefing. Drafted the shared incident workflow and ten acceptance criteria.
