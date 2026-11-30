# Firebreak design system (prototype)

Project-owned identity for the private fire protection prototype. It is not Rahil's personal identity (Proofline) and not a client brand. Tokens live in `src/styles.css`.

## Job of the interface

Two audiences read the same incident at different moments. The site manager needs a clear answer — *is coverage booked, is help coming*. The dispatcher and crew need what changed, where it came from and whether it has been acknowledged. Every screen leads with that answer and keeps provenance one glance away.

## Identity

- **Canvas** warm paper `--canvas #f4f2ed`, panels white, hairlines `--line #e3dfd6`. Ink `#17191e`, muted `#5d626b`.
- **One accent**: ember `--ember #c2410c`. Reserved for incidents, the primary action on a screen, and the assigned unit on the map. Nothing decorative uses it.
- **Semantic roles** (text colour on a tinted ground, always paired with a word): confirmed/synced green, pending amber, needs review slate blue, failed red. Colour never carries state alone.
- **Type**: system sans for interface (sentence case), tabular monospace for references, times, coordinates and revision numbers (`PFP-0001`, `rev 2`, `22:00`).
- **Simulation marking**: anything simulated (apparatus, telemetry, CAD, fixture bot) carries the hatched `SIM` tag. The CAD simulator screen uses a deliberately different, monochrome "external system" treatment.

## Signature treatment: the run rail

Each automation run is drawn as five connected segments — *Received → Webhook accepted → Context read → Decision → Committed*. Segments fill as run events arrive (polling), with the time of each step. Failure turns the current segment red and puts the retry action directly beside it; needs-review ends the rail in slate with the reason. The same rail appears in the customer app (plain-language labels) and on the ops board, so both sides watch the same run.

The second recurring element is the **revision track** on incidents: numbered revision chips with per-unit acknowledgement ticks. A newer unacknowledged revision is outlined in ember and labelled "pending ack".

## Rules

- Primary actions are specific verbs: "Request coverage", "Report smoke", "Send correction", "Acknowledge revision 2", "Mark en route".
- Status and error copy says what happened and the next useful step ("Automation didn't start — webhook returned HTTP 503. Retry automation").
- Crew view is phone-first: one column, 48 px minimum touch targets, the pending revision banner above the fold.
- Every visible control performs its labelled action; simulation controls are grouped and labelled as simulation.
- Motion: only the run rail fill and map marker transitions (200 ms); disabled under `prefers-reduced-motion`.
