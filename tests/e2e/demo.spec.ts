import { test, expect, type Browser, type Page } from "@playwright/test";

/**
 * The full competition demo, driven through the real UI in three separate sessions:
 * customer (desktop), dispatcher (desktop) and Engine 2 crew (phone width). Uses the local fixture bot.
 */
async function signIn(browser: Browser, userId: string, viewport = { width: 1440, height: 1000 }) {
  const ctx = await browser.newContext({ viewport });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/");
  await page.getByTestId(`login-${userId}`).click();
  return { page, errors };
}

test.describe.configure({ mode: "serial" });

let customer: Page;
let ops: Page;
let crew: Page;
const pageErrors: string[][] = [];

test.beforeAll(async ({ browser }) => {
  const c = await signIn(browser, "usr_dana");
  const o = await signIn(browser, "usr_sam");
  const k = await signIn(browser, "usr_priya", { width: 390, height: 844 });
  customer = c.page;
  ops = o.page;
  crew = k.page;
  pageErrors.push(c.errors, o.errors, k.errors);
});

test.afterAll(() => {
  expect(pageErrors.flat(), "no uncaught page errors").toEqual([]);
});

test("1 · customer books overnight coverage; staffed shift appears in both apps", async () => {
  await expect(customer.getByRole("heading", { name: "Northgate Distribution Warehouse" })).toBeVisible();
  await expect(customer.getByText("You can report an incident once a coverage booking is confirmed")).toBeVisible();
  await customer.getByRole("button", { name: "Request coverage" }).click();
  const booking = customer.getByTestId("booking-COV-1001");
  await expect(booking.getByText("Pending automation")).toBeVisible();
  await expect(booking.getByText("Staffed: Alpha watch team with Watch 7")).toBeVisible();
  await expect(booking.getByText("Confirmed")).toBeVisible();
  await expect(ops.getByTestId("shift-COV-1001")).toContainText("Alpha watch team");
  await expect(ops.getByTestId("shift-COV-1001")).toContainText("Watch 7");
});

test("2 · overlapping second request goes to review with an alternative", async () => {
  await customer.getByRole("button", { name: "Request coverage" }).click();
  const second = customer.getByTestId("booking-COV-1002");
  await expect(second.getByText("Needs review: we couldn't staff this exact window")).toBeVisible();
  await expect(second).toContainText("Watch 7");
  await expect(second.getByText("Apparatus standby")).toBeVisible();
  await expect(ops.getByRole("heading", { name: "Review queue" })).toBeVisible();
  // Taking the alternative creates a new request that the bot confirms with different resources.
  await second.getByRole("button", { name: "Request this alternative" }).click();
  await expect(customer.getByTestId("booking-COV-1003").getByText("Staffed: Bravo engine team with Engine 3")).toBeVisible();
});

test("3 · smoke at Building 2 → Engine 2 assigned (Engine 1 busy) with a sourced brief", async () => {
  await customer.getByLabel("Building 2").check();
  await customer.getByRole("button", { name: "Report smoke" }).click();
  const inc = customer.getByTestId("incident-PFP-0001");
  await expect(inc).toContainText("Engine 2 responding");
  await expect(inc.getByText("Unit assigned")).toBeVisible();

  await ops.getByTestId("ops-incident-PFP-0001").getByRole("link", { name: "Open incident" }).click();
  await expect(ops.getByTestId("assignment-rationale")).toContainText("Engine 1 is busy");
  await expect(ops.getByTestId("assignment-rationale")).toContainText("Engine 2 is available");
  await expect(ops.getByText("Caller report SR-0001").first()).toBeVisible();
  await expect(ops.getByTestId("cad-external-id")).toHaveText(/CAD-26-\d+/);

  await expect(crew.getByTestId("crew-banner")).toContainText("Building 2");
  await expect(crew.getByRole("button", { name: "Acknowledge revision 1" })).toBeVisible();
});

test("4 · Engine 2 moves across samples with timestamps; crew marks en route; customer follows", async () => {
  await ops.goto("/ops/fleet");
  await ops.getByTestId("fleet-eng_2").click();
  const sel = ops.getByTestId("selected-unit");
  const coords = sel.locator("dd.mono").first();
  const first = await coords.textContent();
  await expect(coords).not.toHaveText(first ?? "", { timeout: 10_000 });
  await expect(sel).toContainText("replay (simulated feed)");
  await expect(ops.getByTestId("fleet-eng_1")).toContainText("STALE");

  await crew.getByRole("button", { name: "Acknowledge revision 1" }).click();
  await expect(crew.getByTestId("crew-banner")).toContainText("Revision 1 acknowledged");
  await crew.getByRole("button", { name: "Mark en route" }).click();
  await expect(crew.getByRole("button", { name: "En route ✓" })).toBeDisabled();
  await expect(customer.getByTestId("incident-PFP-0001").getByTestId("customer-unit-status")).toContainText("en route");
});

test("5 · correction Building 2 → 3 makes revision 2 on the same incident; rev 1 ack leaves rev 2 pending", async () => {
  const inc = customer.getByTestId("incident-PFP-0001");
  await inc.getByRole("button", { name: "Correct this report" }).click();
  await inc.getByLabel("Building 3").check();
  await inc.getByRole("button", { name: "Send correction" }).click();
  await expect(inc).toContainText("brief rev 2");
  await expect(inc).toContainText("Engine 2 responding");
  await expect(customer.getByTestId("incident-PFP-0002")).toHaveCount(0);

  await expect(crew.getByTestId("crew-banner")).toContainText("you acknowledged revision 1 only");
  await expect(crew.getByTestId("crew-changes")).toContainText("Building 3");
  await expect(crew.getByRole("button", { name: "Acknowledge revision 2" })).toBeVisible();
});

test("6 · CAD keeps one external ID, shows revision 2, and returns on-scene to the app", async () => {
  await ops.goto("/ops");
  await ops.getByTestId("ops-incident-PFP-0001").getByRole("link", { name: "Open incident" }).click();
  const extId = (await ops.getByTestId("cad-external-id").textContent())!;
  await expect(ops.getByText("app rev 2 · CAD rev 2")).toBeVisible();
  await ops.getByRole("link", { name: "CAD simulator" }).first().click();
  const row = ops.getByTestId("cad-row-PFP-0001");
  await expect(row).toContainText(extId);
  await expect(row.getByTestId("cad-rev")).toHaveText("2");
  await expect(ops.locator("tbody tr")).toHaveCount(1);

  await crew.getByRole("button", { name: "Acknowledge revision 2" }).click();
  await expect(crew.getByTestId("crew-banner")).toContainText("Revision 2 acknowledged");

  await row.getByRole("button", { name: "Unit on scene" }).click();
  await expect(row).toContainText("on_scene");
  await expect(crew.getByRole("button", { name: "On scene ✓" })).toBeDisabled();
  await expect(customer.getByTestId("incident-PFP-0001").getByText("On scene", { exact: true }).first()).toBeVisible();
  await ops.goto("/ops");
  await ops.getByTestId("ops-incident-PFP-0001").getByRole("link", { name: "Open incident" }).click();
  await expect(ops.getByText("Engine 2 on scene (from CAD)")).toBeVisible();
});

test("7 · failure and retry; duplicate and delayed callbacks change nothing", async () => {
  // Delayed callback from the first run is rejected; brief stays at rev 2.
  await ops.getByRole("button", { name: /Send delayed callback/ }).click();
  await expect(ops.getByText(/Delayed callback → HTTP 409/)).toBeVisible();
  await expect(ops.getByRole("button", { name: "rev 2" })).toBeVisible();
  await expect(ops.getByRole("button", { name: "rev 3" })).toHaveCount(0);

  await ops.goto("/ops");
  await ops.getByRole("button", { name: /Replay callback/ }).first().click();
  await expect(ops.getByText(/Duplicate callback → HTTP 200: ignored/)).toBeVisible();
  await expect(ops.locator("[data-testid^=shift-]")).toHaveCount(2);

  await ops.getByLabel("Fail the next booking webhook (HTTP 503)").check();
  await expect(ops.getByLabel("Fail the next booking webhook (HTTP 503)")).toBeChecked();
  await customer.getByLabel("Starts").fill("2027-01-08T22:00");
  await customer.getByLabel("Ends").fill("2027-01-09T06:00");
  await customer.getByRole("button", { name: "Request coverage" }).click();
  const failed = customer.getByTestId("booking-COV-1004");
  await expect(failed.getByText("Automation didn't start")).toBeVisible();
  await expect(failed).toContainText("Simulated webhook failure");
  await failed.getByRole("button", { name: "Retry automation" }).click();
  await expect(failed.getByText(/Staffed:/)).toBeVisible();
});

test("8 · CAD outage keeps the brief and offers retry", async () => {
  await ops.goto("/cad-sim");
  await ops.getByLabel(/Simulate outage/).check();
  await expect(ops.getByLabel(/Simulate outage/)).toBeChecked();
  const inc = customer.getByTestId("incident-PFP-0001");
  await inc.getByRole("button", { name: "Correct this report" }).click();
  await inc.getByLabel("Gate A").check();
  await inc.getByRole("button", { name: "Send correction" }).click();
  await expect(inc).toContainText("brief rev 3");
  await ops.goto("/ops");
  await ops.getByTestId("ops-incident-PFP-0001").getByRole("link", { name: "Open incident" }).click();
  await expect(ops.getByText("CAD didn't accept the update")).toBeVisible();
  await expect(ops.getByRole("button", { name: "rev 3" })).toBeVisible();
  await ops.getByRole("button", { name: "Retry CAD sync" }).click();
  await expect(ops.getByText("app rev 3 · CAD rev 3")).toBeVisible();
});

test("9 · EMS handoff: crew observation → clinician review", async () => {
  await crew.getByLabel("Crew observation").fill("One worker coughing, walking unaided, outside Building 3 (fictional)");
  await crew.getByRole("button", { name: "Add observation" }).click();
  await expect(crew.getByText(/1 observation\(s\) sent/)).toBeVisible();
  await expect(ops.getByText("Awaiting clinician review")).toBeVisible();
  await ops.getByLabel("Reviewing clinician").fill("Dr. A. Reviewer (fictional)");
  await ops.getByRole("button", { name: "Record clinician review" }).click();
  await expect(ops.getByText("Clinician reviewed")).toBeVisible();
});

test("10 · crew phone view has no horizontal overflow", async () => {
  const overflow = await crew.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(0);
});

test("11 · role boundaries in the UI", async ({ browser }) => {
  const { page } = await signIn(browser, "usr_dana");
  await page.goto("/ops");
  await expect(page.getByRole("heading", { name: "This area belongs to another role" })).toBeVisible();
  await page.goto("/cad-sim");
  await expect(page.getByRole("heading", { name: "This area belongs to another role" })).toBeVisible();
});

test("12 · customer summary distinguishes waiting, retry, and dispatcher review", async () => {
  await ops.goto("/ops");
  const failResponse = ops.getByLabel("Fail the next response webhook (HTTP 503)");
  const [flagUpdate] = await Promise.all([
    ops.waitForResponse((response) => response.url().endsWith("/api/ops/sim/flags") && response.request().method() === "POST"),
    failResponse.check(),
  ]);
  expect(flagUpdate.ok()).toBe(true);

  await customer.getByLabel("Building 2").check();
  await customer.getByRole("button", { name: "Report smoke" }).click();
  const summary = customer.getByRole("region", { name: "Smoke response" });
  await expect(summary).toContainText("Awaiting engine assignment");
  await expect(summary).toContainText("Dispatch automation needs a retry");

  const incident = customer.getByTestId("incident-PFP-0002");
  await incident.getByRole("button", { name: "Retry automation" }).click();
  // Engine 2 is still assigned to the first incident, and Engine 1 is busy.
  await expect(summary).toContainText("A dispatcher is reviewing this report");
});
