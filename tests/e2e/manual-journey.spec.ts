import { randomUUID } from "node:crypto";

import { expect, test, type Locator, type Page } from "@playwright/test";

import { formatActivityDate } from "../../src/domain/activity/activity-display";
import { expectNoWcagViolations } from "./helpers/accessibility";
import { admin, config, createUser, expectNoOverflow, publicClient, removeUsers, signIn, type User } from "./helpers/fixture";
import { drainEvidenceWorker } from "./helpers/workers";

const BROWSER_TIMEZONE = "Pacific/Pago_Pago";
const PROFILE_TIMEZONE = "Pacific/Kiritimati";
const AI_CLAIM = /analy[sz]|menganalisis|AI suggestion|saran AI/i;
const AI_DISCLAIMERS = [/will not be analyzed now\.?/gi, /works without AI\.?/gi, /tetap berfungsi tanpa AI\.?/gi];

test.use({ timezoneId: BROWSER_TIMEZONE, locale: "en-US" });

function dateInZone(timeZone: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date());
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

async function tabTo(page: Page, target: Locator): Promise<void> {
  await target.waitFor({ state: "visible" });
  const handle = await target.elementHandle();
  if (!handle) throw new Error("Keyboard target disappeared.");
  for (let index = 0; index < 160; index += 1) {
    if (await handle.evaluate((element) => element === document.activeElement)) {
      expect(await handle.evaluate((element) => element.matches(":focus-visible")), "keyboard focus must be visible").toBe(true);
      return;
    }
    await page.keyboard.press("Tab");
  }
  throw new Error("Keyboard traversal did not reach the target control.");
}

async function keyboardType(page: Page, target: Locator, text: string): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.type(text);
}

async function keyboardPress(page: Page, target: Locator, key = "Enter"): Promise<void> {
  await tabTo(page, target);
  await page.keyboard.press(key);
}

async function expectAiFree(page: Page, label: string): Promise<void> {
  let text = await page.locator("body").innerText();
  for (const disclaimer of AI_DISCLAIMERS) text = text.replace(disclaimer, "");
  expect(text.match(AI_CLAIM), `${label} must not claim AI analysis or suggestions`).toBeNull();
}

async function uploadEvidence(page: Page, filename: string, bytes: Buffer): Promise<string> {
  await page.waitForLoadState("networkidle");
  await expect(page.getByText("Loading evidence…", { exact: true })).toHaveCount(0);
  const reserved = page.waitForResponse((response) => new URL(response.url()).pathname === "/api/evidence" && response.request().method() === "POST");
  await page.getByLabel("Choose an evidence file").setInputFiles({ name: filename, mimeType: "application/pdf", buffer: bytes });
  const reservation = await reserved;
  expect(reservation.status()).toBe(200);
  const body = (await reservation.json()) as { id: string };
  await expect(page.locator(".evidence-item").filter({ hasText: filename }).getByText("Security check in progress", { exact: true })).toBeVisible();
  return body.id;
}

async function waitForReady(page: Page, filename: string): Promise<void> {
  const row = page.locator(".evidence-item").filter({ hasText: filename });
  await expect(async () => {
    if (!(await row.getByText("Ready", { exact: true }).isVisible())) {
      await page.getByRole("button", { name: "Refresh evidence", exact: true }).click();
    }
    await expect(row.getByText("Ready", { exact: true })).toBeVisible({ timeout: 2_000 });
  }).toPass({ timeout: 30_000 });
}

test("manual journey (F02-F06): onboarding, profile timezone mismatch, project, achievement, ClamAV evidence, timeline, isolation, without AI", async ({ page, browser }, testInfo) => {
  const aiVariables = Object.keys(process.env).filter((key) => /(^|_)(AI|OPENAI|ANTHROPIC|GEMINI|LLM)(_|$)/i.test(key));
  expect(aiVariables, "manual journey must run without AI configuration").toEqual([]);

  const { url, publicKey } = config();
  const suffix = randomUUID().slice(0, 8);
  const note = `M2 graduate note ${suffix}: prepared the capstone demo\nwith keyboard only`;
  const projectTitle = `M2 Capstone ${suffix}`;
  const achievementTitle = `M2 Capstone demo ${suffix}`;
  const secondTitle = `M2 Project follow-up ${suffix}`;
  const role = `M2 Teaching assistant ${suffix}`;
  const organization = `M2 University ${suffix}`;
  const proof = Buffer.from(`%PDF-1.7\nM2 gate proof ${suffix}\n%%EOF\n`);
  const activityProof = Buffer.from(`%PDF-1.7\nM2 activity proof ${suffix}\n%%EOF\n`);

  const graduate = await createUser("graduate", { onboarded: false, emailPrefix: "m2-journey" });
  const other = await createUser("other", { name: "M2 other", emailPrefix: "m2-journey" });

  try {
    // 1. Onboarding without CV/employment + profile timezone Pacific/Kiritimati vs browser Pacific/Pago_Pago.
    await signIn(page, graduate, "/onboarding/import");
    await expect(page.getByRole("button", { name: "Upload and extract", exact: true })).toBeDisabled();
    await expectAiFree(page, "onboarding import");
    await page.getByRole("link", { name: "Start manually", exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/profile\?mode=onboarding$/);
    await page.getByLabel("Display name").fill(`M2 Graduate ${suffix}`);
    await page.getByLabel("Time zone").fill(PROFILE_TIMEZONE);
    await page.getByRole("button", { name: "Continue to dashboard", exact: true }).click();
    await expect(page).toHaveURL(/\/dashboard$/);
    await expect(page.locator(".dashboard-stat-card")).toHaveCount(0);
    await expect(page.getByRole("link", { name: "Import CV" })).toHaveAttribute("href", "/onboarding/import");
    await expectAiFree(page, "empty dashboard");

    // 2. Capture activity via keyboard only; occurred_on uses profile timezone (disagreeing with browser timezone).
    await page.keyboard.press("Tab");
    await expect(page.locator(".skip-link")).toBeFocused();
    await keyboardPress(page, page.locator(".workspace-topbar").getByRole("link", { name: "Quick log", exact: true }));
    await expect(page).toHaveURL(/\/activity\/new/);
    await expect(page.locator("#quick-log-note")).toBeFocused();
    const expectedDate = dateInZone(PROFILE_TIMEZONE);
    expect(expectedDate, "fixture timezones must disagree on calendar date").not.toBe(dateInZone(BROWSER_TIMEZONE));
    await expect(page.locator('[name="occurred_on"]')).toHaveValue(expectedDate);
    await page.keyboard.type(note);
    await expectAiFree(page, "capture");

    let release: () => void = () => {};
    let fetched = false;
    const held = new Promise<void>((resolve) => { release = resolve; });
    await page.route((u) => u.pathname === "/activity/new", async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      fetched = true;
      await held;
      await route.fulfill({ response });
    });
    const saveButton = page.locator("#quick-log-note-form button[type='submit']");
    await tabTo(page, saveButton);
    const saving = page.keyboard.press("Enter");
    try {
      await expect.poll(() => fetched, { timeout: 15_000 }).toBe(true);
      await expect(saveButton).toBeDisabled();
      await expect(page.getByText("Activity saved.", { exact: true })).toHaveCount(0);
    } finally {
      release();
    }
    await saving;
    await page.unroute((u) => u.pathname === "/activity/new");
    await expect(page).toHaveURL(/\/activity\/[0-9a-f-]{36}/i);
    const activityId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    await page.goto("/activity");
    const activityRow = page.locator(".activity-list-row").filter({ hasText: `M2 graduate note ${suffix}` });
    await expect(activityRow).toContainText(formatActivityDate(expectedDate, "en"));

    const ownerRead = publicClient();
    if ((await ownerRead.auth.signInWithPassword({ email: graduate.email, password: graduate.password })).error) throw new Error("Owner read failed.");
    expect((await ownerRead.from("activities").select("occurred_on, raw_text, analysis_state").eq("id", activityId).single()).data).toEqual({
      occurred_on: expectedDate, raw_text: note, analysis_state: "not_requested",
    });

    // 3. Create active project and attach activity, then confirm derived Achievement without metrics/evidence.
    await page.goto("/projects/new");
    const projectForm = page.locator("#project-create-form");
    await keyboardType(page, projectForm.getByLabel("Title"), projectTitle);
    await tabTo(page, projectForm.locator('[name="status"]'));
    await page.keyboard.type("Active");
    await tabTo(page, projectForm.locator('[name="start_precision"]'));
    await page.keyboard.type("Month");
    await keyboardType(page, projectForm.locator('[name="start_year"]'), "2026");
    await tabTo(page, projectForm.locator('[name="start_month"]'));
    await page.keyboard.type("September");
    await keyboardPress(page, projectForm.getByRole("button", { name: "Create project", exact: true }));
    await expect(page).toHaveURL(/\/projects\/[0-9a-f-]{36}/i);
    const projectId = new URL(page.url()).pathname.split("/").at(-1) ?? "";

    await keyboardPress(page, page.getByRole("button", { name: "Attach existing activity", exact: true }));
    const attachDialog = page.getByRole("dialog", { name: "Attach existing activity" });
    const candidate = attachDialog.locator(".project-candidate-row").filter({ hasText: `M2 graduate note ${suffix}` });
    await keyboardPress(page, candidate.getByRole("button", { name: "Attach", exact: true }));
    await expect(candidate).toHaveCount(0);
    if (await attachDialog.isVisible()) await page.keyboard.press("Escape");

    await page.goto(`/activity/${activityId}`);
    await keyboardPress(page, page.getByRole("link", { name: "Create Achievement", exact: true }));
    await keyboardPress(page, page.getByRole("button", { name: "New Achievement", exact: true }));
    await expect(page).toHaveURL(/\/achievements\/[0-9a-f-]{36}/i);
    const achievementId = new URL(page.url()).pathname.split("/").at(-1) ?? "";
    await expect(page.locator(".achievement-detail-context")).toContainText(`Project: ${projectTitle}`);
    await keyboardType(page, page.getByLabel("Title", { exact: true }), achievementTitle);
    await keyboardType(page, page.getByLabel("Contribution", { exact: true }), "Built and rehearsed the capstone demo");
    await keyboardType(page, page.getByLabel("Outcome", { exact: true }), "The panel accepted the demo without follow-up questions");
    const achievedOn = page.getByLabel("Achieved on", { exact: true });
    for (const digits of ["20092026", "09202026"]) {
      await tabTo(page, achievedOn);
      await page.keyboard.type(digits);
      if ((await achievedOn.inputValue()) === "2026-09-20") break;
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Shift+Tab");
    }
    await keyboardType(page, page.getByLabel("Add a skill label", { exact: true }), "Public speaking");
    await keyboardPress(page, page.getByRole("button", { name: "Add skill", exact: true }));
    await expectAiFree(page, "achievement draft");
    await keyboardPress(page, page.getByRole("button", { name: "Confirm Achievement", exact: true }));
    await expect(page.getByText("Achievement confirmed and eligible for future CV selection.", { exact: true }).first()).toBeVisible();

    // 4. ClamAV scanned evidence on achievement & activity; activity evidence does not transfer to sibling achievements.
    const achievementEvidenceId = await uploadEvidence(page, "m2-proof.pdf", proof);
    await drainEvidenceWorker();
    await waitForReady(page, "m2-proof.pdf");
    const dlPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Download m2-proof.pdf", exact: true }).click();
    const chunks: Buffer[] = [];
    for await (const chunk of await (await dlPromise).createReadStream()) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).equals(proof)).toBe(true);

    await page.goto(`/activity/${activityId}`);
    await uploadEvidence(page, "m2-activity.pdf", activityProof);
    await drainEvidenceWorker();
    await waitForReady(page, "m2-activity.pdf");

    await page.goto(`/projects/${projectId}`);
    await page.getByRole("link", { name: "Create Achievement", exact: true }).click();
    await page.getByRole("button", { name: "New Achievement", exact: true }).click();
    await expect(page).toHaveURL(/\/achievements\/[0-9a-f-]{36}/i);
    await page.getByLabel("Title", { exact: true }).fill(secondTitle);
    await page.getByLabel("Contribution", { exact: true }).fill("Summarised panel feedback");
    await page.getByLabel("Outcome", { exact: true }).fill("The team agreed on next iteration");
    await page.getByLabel("Achieved on", { exact: true }).fill("2026-09-21");
    await page.getByRole("button", { name: "Confirm Achievement", exact: true }).click();
    await page.goto("/dashboard");
    await expect(page.getByRole("link", { name: "Confirmed achievements 2" })).toBeVisible();
    await expect(page.getByRole("link", { name: "1 confirmed achievement has no ready evidence." })).toBeVisible();
    await expect(page.getByText(/m2-proof\.pdf|m2-activity\.pdf/)).toHaveCount(0);

    // 5. Standalone achievement confirms cleanly & timeline renders project/experience links + deep links.
    await page.goto("/settings/profile");
    const addExp = page.getByRole("heading", { name: "Experience", exact: true }).locator("xpath=ancestor::section[1]").locator(":scope > details").last();
    if (!(await addExp.evaluate((e) => (e as HTMLDetailsElement).open))) await addExp.locator("summary").first().click();
    const expForm = addExp.locator("form");
    await expForm.locator('[name="organization"]').fill(organization);
    await expForm.locator('[name="role_title"]').fill(role);
    await expForm.locator('[name="start_precision"]').selectOption("year");
    await expForm.locator('[name="start_year"]').fill("2024");
    await expForm.getByRole("button", { name: "Save record" }).click();
    await expect(expForm.getByRole("status")).toContainText("Record saved.");

    await page.goto("/timeline");
    await expectAiFree(page, "timeline");
    await expect(page.locator(".timeline-event").filter({ has: page.getByRole("link", { name: role, exact: true }) })).toContainText(organization);
    await page.getByRole("link", { name: role, exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/profile\?record=[0-9a-f-]{36}#experience-[0-9a-f-]{36}/);

    // 6. Dark mobile viewport & two-account isolation.
    const baseURL = String(testInfo.project.use.baseURL);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.context().addCookies([{ name: "wp-theme", value: "dark", url: baseURL }]);
    await page.goto("/timeline");
    await expectNoOverflow(page, "manual timeline 360 dark");
    await expectNoWcagViolations(page, testInfo, "manual-timeline-360-dark");

    const otherContext = await browser.newContext({ baseURL, timezoneId: BROWSER_TIMEZONE, locale: "en-US" });
    const otherPage = await otherContext.newPage();
    try {
      await signIn(otherPage, other, "/dashboard");
      const randomId = randomUUID();
      await otherPage.goto(`/achievements/${randomId}`);
      const randomText = await otherPage.locator("main").innerText();
      await otherPage.goto(`/achievements/${achievementId}`);
      expect(await otherPage.locator("main").innerText()).toBe(randomText);
      expect((await otherContext.request.post(`/api/evidence/${achievementEvidenceId}/download`, { headers: { origin: baseURL } })).status()).toBe(404);
    } finally {
      await otherContext.close();
    }
    void url;
    void publicKey;
    void admin;
  } finally {
    await removeUsers([graduate, other]);
    await drainEvidenceWorker();
  }
});
