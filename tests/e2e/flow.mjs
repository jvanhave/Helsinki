// End-to-end smoke test against `next start` + local Supabase.
// Usage: BASE=http://127.0.0.1:3000 SHOTS=./shots node tests/e2e/flow.mjs
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
const { chromium, devices } = require("playwright");

const BASE = process.env.BASE ?? "http://127.0.0.1:3000";
const SHOTS = process.env.SHOTS ?? "./shots";
mkdirSync(SHOTS, { recursive: true });
const run = Math.random().toString(36).slice(2, 7);
const ownerEmail = `owner-${run}@example.test`;
const techEmail = `tech-${run}@example.test`;
const PW = "password-123";
const VIN = "1FUJGLDR3CLBP8834";

let step = 0;
const log = (m) => console.log(`${String(++step).padStart(2, "0")}. ${m}`);
const fail = (m) => { console.error(`FAIL: ${m}`); process.exitCode = 1; throw new Error(m); };
const expectText = async (page, text, timeout = 8000) => {
  await page.getByText(text, { exact: false }).first().waitFor({ timeout }).catch(() => fail(`expected text: ${text}`));
};

const browser = await chromium.launch();
const phone = devices["iPhone 13"];
const errors = [];
const watch = (page, who) => {
  page.on("crash", () => errors.push(`${who}: PAGE CRASHED`));
  if (process.env.DEBUG) {
    page.on("framenavigated", (f) => f === page.mainFrame() && console.log(`  [${who}] nav ${f.url()}`));
    page.on("console", (m) => console.log(`  [${who}] ${m.type()} ${m.text().slice(0, 160)}`));
  }
  page.on("pageerror", (e) => errors.push(`${who}: ${e.message}`));
  page.on("console", (m) => m.type() === "error" && !/Failed to load resource|ERR_INTERNET_DISCONNECTED|ERR_NETWORK|vpic/i.test(m.text()) && errors.push(`${who} console: ${m.text()}`));
};

try {
  // ---------------------------------------------------------------- owner
  const ownerCtx = await browser.newContext({ ...phone, permissions: ["clipboard-read", "clipboard-write"] });
  const owner = await ownerCtx.newPage();
  watch(owner, "owner");
  await owner.goto(`${BASE}/`);
  await owner.waitForURL(/\/login/);
  await owner.screenshot({ path: `${SHOTS}/01-login.png` });
  log("redirected to login");

  await owner.getByRole("button", { name: /New shop\? Create an account/ }).click();
  await owner.getByLabel("Email").fill(ownerEmail);
  await owner.getByLabel("Password").fill(PW);
  await owner.getByRole("button", { name: "Create account" }).click();
  await owner.getByLabel("Shop name").fill("Northside Mobile Diesel");
  await owner.getByLabel("Your name").fill("Frank");
  await owner.screenshot({ path: `${SHOTS}/02-onboarding.png` });
  await owner.getByRole("button", { name: "Create shop" }).click();
  await expectText(owner, "No open jobs");
  log("signed up and created a shop");

  // New job
  await owner.getByRole("button", { name: "New job" }).click();
  await owner.waitForURL(/\/job\?id=/);
  await owner.getByLabel("Customer", { exact: true }).fill("Acme Freight");
  await owner.getByLabel("Unit #").fill("412");
  await owner.getByLabel("VIN", { exact: true }).fill(VIN.toLowerCase());
  await expectText(owner, "Valid VIN");
  await owner.getByLabel("VIN", { exact: true }).fill("1FUJGLDR5CLBP8834");
  await expectText(owner, "Check digit doesn't match");
  await owner.getByLabel("VIN", { exact: true }).fill(VIN);
  log("VIN check digit validation works (good and bad VIN)");

  await owner.getByLabel("Year").fill("2012");
  await owner.getByLabel("Make").fill("Freightliner");
  // Gate: cannot complete without mileage
  await owner.getByRole("button", { name: /Mark completed · needs Mileage/ }).click();
  await expectText(owner, "Still needed: Mileage");
  log("completion gate blocks missing mileage");
  await owner.getByLabel(/^Mileage/).fill("412300");

  await owner.getByLabel("What the customer reports").fill("air leak at rear axle");
  await owner.getByLabel("Cause: what you found").fill("chafed air line ds");
  await owner.getByLabel("Correction: what you did").fill("r&r 3/8 air line, ckd ok");
  await owner.getByLabel("Labor hours").first().fill("1.5");
  await owner.getByRole("button", { name: "Chassis grease" }).click();
  await owner.getByRole("button", { name: "Add part" }).click();
  await owner.getByLabel("Part", { exact: true }).fill("Air line 3/8");
  await owner.getByLabel("Cost each $").fill("10.10");
  await owner.getByLabel("Qty").fill("2");
  // labor 2.0h*125=250, parts 24.24, supplies 25 => 299.24
  await expectText(owner, "$299.24");
  log("totals computed: 2.0 hr + parts w/ 20% markup + 10% supplies = $299.24");
  await owner.screenshot({ path: `${SHOTS}/03-job-editor.png`, fullPage: true });

  await owner.getByRole("button", { name: "Invoice description" }).click();
  const txt = await owner.getByLabel("Invoice description", { exact: true }).inputValue();
  if (!txt.includes("Removed and replaced 3/8 air line, checked operating normally.")) fail(`write-up: ${txt}`);
  if (!txt.includes("Chassis Lubrication")) fail("service text missing from write-up");
  log("invoice write-up expands shorthand and includes service text");

  await expectText(owner, "Saved", 10000);
  owner.once("dialog", (d) => d.accept());
  await owner.getByRole("button", { name: "✓ Mark completed" }).click();
  await expectText(owner, "Marked completed");
  await owner.getByLabel("Invoice number").fill("INV-1042");
  await owner.getByRole("button", { name: "Mark invoiced" }).click();
  await expectText(owner, "Invoiced", 8000);
  await expectText(owner, "Invoice INV-1042");
  log("job moved Open → Completed → Invoiced");

  const dl = owner.waitForEvent("download", { timeout: 15000 }).catch(() => null);
  await owner.getByRole("button", { name: /Customer report/ }).click();
  const file = await dl;
  if (!file) fail("PDF report did not download");
  await file.saveAs(`${SHOTS}/report.pdf`);
  log(`customer report PDF generated (${file.suggestedFilename()})`);

  // Board
  await owner.getByRole("link", { name: "Back" }).click();
  await owner.getByRole("button", { name: /^Invoiced/ }).click();
  await expectText(owner, "Acme Freight · #412");
  await owner.getByLabel("Search jobs").fill("1FUJGLDR");
  await expectText(owner, "1 match across all tabs");
  await owner.getByLabel("Search jobs").fill("");
  log("board tabs and cross-tab VIN search work");

  // Customers page linked automatically
  await owner.getByRole("link", { name: "Customers" }).click();
  await expectText(owner, "Acme Freight");
  await owner.getByRole("button", { name: /Acme Freight/ }).click();
  await expectText(owner, "Unit 412");
  await owner.screenshot({ path: `${SHOTS}/05-customers.png`, fullPage: true });
  log("customer + unit records were created from the job");

  // Settings
  await owner.getByRole("link", { name: "Settings" }).click();
  await owner.getByLabel("Parts markup %").fill("25");
  await expectText(owner, "$125.00 parts"); // example card updates live: $100 part + 25%
  await owner.getByRole("button", { name: "Save settings" }).click();
  await expectText(owner, "Settings saved");
  await owner.screenshot({ path: `${SHOTS}/06-settings.png`, fullPage: true });
  log("pricing settings saved with live worked example");

  // Team: add a tech
  await owner.getByRole("link", { name: "Team" }).click();
  await owner.getByRole("button", { name: "Add person" }).click();
  await owner.getByLabel("Name").fill("Mike");
  await owner.getByLabel("Email").fill(techEmail);
  await owner.getByLabel("Temporary password").fill(PW);
  await owner.getByRole("button", { name: "Add to shop" }).click();
  await expectText(owner, techEmail);
  await owner.screenshot({ path: `${SHOTS}/07-team.png`, fullPage: true });
  log("owner added a tech with a temporary password");

  // ------------------------------------------------------------------ tech
  const techCtx = await browser.newContext(phone);
  const tech = await techCtx.newPage();
  watch(tech, "tech");
  await tech.goto(`${BASE}/login`);
  await tech.getByLabel("Email").fill(techEmail);
  await tech.getByLabel("Password").fill(PW);
  await tech.getByRole("button", { name: "Sign in" }).click();
  await expectText(tech, "Northside Mobile Diesel");
  if (await tech.getByRole("link", { name: "Team" }).count()) fail("tech can see Team nav");
  await tech.getByRole("link", { name: "Account" }).click();
  if (await tech.getByText("Parts markup %").count()) fail("tech can see pricing settings");
  log("tech signs in; no Team page and no pricing settings");

  await tech.getByRole("link", { name: "Jobs" }).click();
  await tech.getByRole("button", { name: /^Invoiced/ }).click();
  await tech.getByText("Acme Freight · #412").click();
  await expectText(tech, "invoiced and locked");
  if (await tech.getByLabel("Unit #").isEnabled()) fail("invoiced job is editable by tech");
  log("invoiced job is read-only for the tech");

  // ------------------------------------------------------- offline new job
  await tech.goto(`${BASE}/`);
  await expectText(tech, "No open jobs");
  // Like a real phone after first use: the service worker has installed and cached the app.
  await tech.waitForFunction(() => !!navigator.serviceWorker?.controller, null, { timeout: 15000 })
    .catch(() => fail("service worker never took control"));
  await tech.waitForTimeout(1500);
  await techCtx.setOffline(true);
  await tech.getByRole("button", { name: "New job" }).click();
  await tech.waitForURL(/\/job\?id=/);
  await tech.waitForLoadState("load");
  await expectText(tech, "Job saved on this device");
  await tech.getByLabel("Customer", { exact: true }).fill("Acme Freight");
  await tech.getByLabel("Unit #").fill("77");
  await tech.getByLabel("What the customer reports").fill("trailer lights out");
  const typed = await tech.getByLabel("What the customer reports", { exact: true }).inputValue();
  if (typed !== "trailer lights out") fail(`offline typing did not register: "${typed}"`);
  await expectText(tech, "Offline · 1 to sync");
  await tech.screenshot({ path: `${SHOTS}/08-offline.png` });
  log("job created and edited with no network (saved on device)");
  await tech.reload().catch(() => {}); // survives a reload while offline? (needs SW; dev-safe fallback below)
  await techCtx.setOffline(false);
  await tech.goto(`${BASE}/`);
  await expectText(tech, "trailer lights out", 10000);
  await expectText(tech, "Saved", 15000);
  const card = tech.getByRole("link", { name: /Acme Freight · #77/ });
  await card.getByText(/Job \d+/).waitFor({ timeout: 10000 }).catch(() => fail("offline job never got a server job number"));
  log("offline job synced when back online and received a job number");

  // ------------------------------------------- concurrent edit → merge
  const offlineJobUrl = await card.getAttribute("href");
  await owner.goto(`${BASE}${offlineJobUrl}`);
  await expectText(owner, "trailer lights out");
  await tech.goto(`${BASE}${offlineJobUrl}`);
  await techCtx.setOffline(true);
  await tech.getByLabel("Cause: what you found").fill("broken ground wire");
  await owner.getByLabel("Make").fill("Utility");
  await expectText(owner, "Saved", 10000);
  await owner.waitForTimeout(1500);
  await techCtx.setOffline(false);
  await tech.evaluate(() => window.dispatchEvent(new Event("online")));
  await tech.waitForTimeout(4000);
  await owner.reload();
  await expectText(owner, "broken ground wire", 10000);
  if ((await owner.getByLabel("Make").inputValue()) !== "Utility") fail("owner's edit lost in merge");
  log("simultaneous edits on two devices merged (no overwrite)");

  await owner.goto(`${BASE}/`);
  await owner.screenshot({ path: `${SHOTS}/04-board.png` });

  // dark mode screenshot of editor
  await owner.goto(`${BASE}${offlineJobUrl}`);
  await owner.evaluate(() => { localStorage.setItem("shopsheet:theme", "dark"); document.documentElement.dataset.theme = "dark"; });
  await owner.screenshot({ path: `${SHOTS}/09-dark.png` });

  // desktop
  const desk = await browser.newContext({ viewport: { width: 1280, height: 860 } });
  const dp = await desk.newPage();
  await dp.goto(`${BASE}/login`);
  await dp.getByLabel("Email").fill(ownerEmail);
  await dp.getByLabel("Password").fill(PW);
  await dp.getByRole("button", { name: "Sign in" }).click();
  await expectText(dp, "trailer lights out");
  await dp.screenshot({ path: `${SHOTS}/10-desktop.png` });
  log("desktop layout renders");

  if (errors.length) fail(`browser errors:\n${errors.join("\n")}`);
  console.log("\nALL E2E CHECKS PASSED");
} catch (e) {
  let i = 0;
  for (const ctx of browser.contexts()) for (const pg of ctx.pages()) {
    await pg.screenshot({ path: `${SHOTS}/fail-${i++}.png` }).catch(() => {});
    console.error(`page ${i - 1}: ${pg.url()}`);
  }
  if (errors.length) console.error(errors.join("\n"));
  throw e;
} finally {
  await browser.close();
}
