# Firebreak design system

Firebreak is a simulated private fire protection workflow. The site manager needs to see whether coverage is booked and who is responding. Dispatchers need the active incident, its assignment and any pending acknowledgment. Crews need the reported location, what changed, where the information came from and the next action.

## Visual system

- Use warm paper for the canvas, white for work surfaces, charcoal for navigation and ember for incident attention and the primary action. Green indicates confirmed or synced, amber indicates pending, slate blue indicates review and red indicates failure. Pair each status color with a text label.
- Use system sans for the interface and tabular monospace for identifiers, timestamps, coordinates and revision numbers. The welcome screen uses large, tightly set type. Operational screens use common headings, panel spacing and 8–32 px spacing tokens.
- Mark simulated apparatus, telemetry, CAD, and fixture automation with the hatched SIM tag. The CAD simulator keeps its own dark, monospace treatment.
- The home page groups signed demo links by role. The charcoal stage displays a CSS 3D model of the fictional Northgate site, with two warehouses, Gate A and Engine 2. It is a schematic illustration. Fleet positions and trails still use the original coordinate projection. Site-plan roof and wall facets give the buildings depth while retaining their projected locations.

## Workflows and interaction

- The dispatch board leads with incidents in desktop and mobile reading order. Pending acknowledgment gets an ember edge. The incident detail title names what was reported and where, with the reference and status immediately above it.
- In the site portal, coverage is the first primary action. Once coverage is confirmed, the smoke-report action takes visual priority.
- The crew view is one column with 16 px side gutters at phone widths. A 52 px acknowledgment button sits below the revision and change summary. Unit status controls have 48 px targets. Source labels accompany the brief.
- Use specific action labels and keep keyboard focus visible. Fleet list buttons and selectable map markers support both Enter and Space and expose their selection state.
- The run rail displays five connected, timestamped stages as data arrives. The active stage holds a steady amber fill. Failures indicate the affected stage, with the retry control beside the result.
- Buttons give brief press feedback. State transitions are 240 ms. The crew’s revision callout enters once per revision. The landing model only turns when the rotate control is used. Reduced-motion mode shows each resulting state immediately.
