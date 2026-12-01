<img src="assets/icon.svg" width="64" height="64" alt="">

# SpaceXSI Hackothon · Firebreak private fire protection prototype

Created in [T3 Code](https://t3.codes).

A private contractor sells scheduled fire watch and apparatus standby. A site manager books coverage and reports smoke at a covered building. Dispatchers and crews share an operations board. Two bot routines run booking and response coordination over webhooks. Everything is synthetic: sites, crews, engines, GPS fixes, the CAD system and clinical notes. Nothing here connects to 911, real apparatus, a vendor CAD or patient data.

- Spec: [docs/specs/private-fire-protection.md](docs/specs/private-fire-protection.md)
- Architecture, routine templates and webhook flow: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- Design rules: [docs/DESIGN.md](docs/DESIGN.md)

## Run it locally

Requires Node 24+ (uses the built-in `node:sqlite`).

```bash
npm install
npm run build        # builds the React client into dist/client
npm start            # API + client on http://localhost:8787
```

Open http://localhost:8787 and use the demo sign-in cards. Use separate browser windows (or a private window) for the customer, dispatcher and crew so the sessions stay separate. The crew view is phone-first; use device emulation at 390 px wide.

Development with hot reload: `npm run dev` (API on 8787, Vite on http://localhost:5173).

Reset the demo fixture: `npm run seed`, or **Reset demo data** in the ops board's simulation controls. Data lives in `./data` (`app.db`, and `cad-sim.db` for the CAD simulator).

## Demo order (about 3 minutes)

1. **Customer** (Dana Ortiz): keep *Overnight fire watch* and tonight's 22:00–06:00 window, then select **Request coverage**. Watch the run rail fill. The booking confirms *Alpha watch team with Watch 7*.
2. **Dispatcher** (Sam Rivera): the staffed shift appears under *Upcoming shifts*. *(Optional: book the same window again. It goes to review with an Apparatus standby alternative.)*
3. **Customer**: choose **Building 2** and select **Report smoke**.
4. **Dispatcher**: open PFP-0001. *Why this unit* shows that Engine 1 is busy and Engine 2 was assigned. CAD shows a `CAD-26-…` external ID.
5. **Fleet map**: Engine 2 moves along Ridge Road with timestamped samples. Engine 1 is marked stale.
6. **Crew** (Lt. Priya Shah, phone width): **Acknowledge revision 1**, then **Mark en route**. The customer card follows.
7. **Customer**: **Correct this report**, choose **Building 3**, then **Send correction**. Revision 2 lands on the same incident and Engine 2 stays assigned. The crew banner says *you acknowledged revision 1 only*.
8. **CAD simulator**: the same external ID now shows rev 2. Crew acknowledges revision 2. In the CAD simulator, select **Unit on scene**. The ops timeline shows *Engine 2 on scene (from CAD)*, and both apps show on scene.
9. Failure paths, all in the UI: *Fail the next booking webhook*, then **Retry automation**. **Replay callback** returns *ignored*. **Send delayed callback** returns HTTP 409. The CAD simulator's outage toggle produces *CAD didn't accept the update*, then **Retry CAD sync** recovers it.

## Build together in Grok Build

Create a Project from **Agents Window → Projects → New Project**, select this GitHub repository, and invite teammates from the Project's **Invite** menu. Each teammate needs repository access and a seat on the same Grok Build team. Everyone gets their own coordinator chat and uses the shared task board. Teammates can ask their agents to open pull requests from their own branches through the UI.

Split the first round by workflow: customer experience (`src/customer/`), dispatcher experience (`src/ops/OpsBoard.tsx`, `src/ops/IncidentDetail.tsx`, `src/ops/FleetView.tsx`), and crew experience (`src/ops/CrewView.tsx`). Coordinate shared styles and components on the task board before editing them. Review each pull request and run `npm run check` on the integrated build.

For a shared demo, open one running instance and select **Copy demo link** on its landing page. The link uses that instance's address, so everyone needs access to the same instance. Ask each teammate to choose a different role and follow the demo order above.

## Use real Grok Bot routines

1. Deploy the app to an HTTPS URL that Grok Bot can reach. The app is one Node process. Persistent disk is required for `DATA_DIR`.
2. Create two Grok Bot routines with webhook triggers. Paste the templates from [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#routine-templates). Each routine's **Webhook** section shows a *POST to* URL and a *key*.
3. Set the environment variables (see `.env.example`):

   ```bash
   BOT_MODE=grok
   PUBLIC_BASE_URL=https://your-deployment.example
   GROK_BOOKING_WEBHOOK_URL=...   GROK_BOOKING_WEBHOOK_KEY=...
   GROK_RESPONSE_WEBHOOK_URL=...  GROK_RESPONSE_WEBHOOK_KEY=...
   SESSION_SECRET=<long random>   CAD_SIM_API_KEY=<random>   CAD_INBOUND_SECRET=<random>
   ```

4. Book coverage in the customer app. The ops board's run shows `Grok Bot` and moves through *Accepted → Context read → Decision → Committed* only when the routine calls back. Compare the run ID against the routine's run history in Grok Bot.

If a webhook URL or key is missing in grok mode, runs fail visibly with *Webhook not configured: set GROK_…*, and **Retry** becomes available once it is fixed.

## Checks

```bash
npm run typecheck    # server + client TypeScript
npm test             # API workflow + Grok-mode contract tests (node:test, in-memory DB)
npm run test:e2e     # builds, starts a fresh server, drives the full demo in Chromium (3 sessions)
npm run check        # all of the above
```

## Status

| Area | State |
|---|---|
| Customer and employee apps, booking, dispatch, revisions, acknowledgements, telemetry, CAD simulator, EMS handoff | Implemented; covered by API and browser tests |
| Grok webhook → context → decision contract | Verified against a local stand-in endpoint (`tests/api/grok-contract.test.ts`) |
| Real Grok Bot routine runs | **Not verified.** Needs routine webhook URLs and keys plus a public HTTPS deployment |
| Deployment | Not deployed from this workspace |
| Voice intake | Not built (optional in spec) |

## Build with the team

The GitHub repository is private. Each contributor needs repository access and
their own Grok account. Install [Grok Build](https://docs.x.ai/build/overview)
using the official installer, then clone and open the project:

```bash
curl -fsSL https://x.ai/cli/install.sh | bash
gh repo clone RahilBhavan/spacexsi-hackothon
cd spacexsi-hackothon
npm ci
grok
```

For local development, the default fixture bot uses synthetic data and needs no
routine credentials. Run `npm run dev` to start the app and `npm run check` to
verify both workflows. Keep Grok Bot webhook keys in the deployment environment.

### Teammate setup prompt

After accepting the GitHub and Grok Build Project invitations, paste this into your Firebreak coordinator chat:

> You are joining Firebreak in the `RahilBhavan/spacexsi-hackothon` GitHub repository. Open the project task board, pick one unclaimed task, and confirm its scope. Use a separate branch from `main`. Read `docs/DESIGN.md`, preserve the simulation and role boundaries, and coordinate shared component edits on the board. Run `npm run check`. Open a draft pull request with the result, verification, and screenshots for UI changes, then send Rahil the PR link. Rahil reviews and merges changes through GitHub. Leave the PR open for him, and use an isolated preview for proposed work.

Use the published team demo for approved changes and the pull request preview for changes under review. Keep tests and previews on synthetic fixtures.
