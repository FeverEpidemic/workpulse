import { randomUUID } from "node:crypto";

import { expect, test, type Page } from "@playwright/test";

import type { EvidencePublicRecord } from "../../src/features/evidence/contracts";
import type { Database } from "../../src/server/supabase/database.types";
import { expectNoWcagViolations } from "./helpers/accessibility";
import { createUser, expectNoOverflow, removeUsers, storageStateFor, type Client, type User } from "./helpers/fixture";
import { drainEvidenceWorker } from "./helpers/workers";

const TEST_PDF = Buffer.from("%PDF-1.7\nWorkPulse evidence fixture\n%%EOF\n");

async function createProject(owner: Client, title: string): Promise<string> {
  const result = await owner.rpc("create_project_idempotent", {
    p_operation_key: randomUUID(), p_title: title, p_description: null, p_user_role: null, p_outcome: null,
    p_status: "active", p_start_date: null, p_start_precision: null, p_end_date: null, p_end_precision: null,
    p_is_current: false, p_experience_id: null,
  } as unknown as Database["public"]["Functions"]["create_project_idempotent"]["Args"]);
  const id = result.data?.[0]?.project_id;
  if (result.error || !id) throw new Error("Evidence Project fixture setup failed.");
  return id;
}

async function createActivity(owner: Client, rawText: string, occurredOn: string): Promise<string> {
  const result = await owner.rpc("create_activity_idempotent", {
    p_operation_key: randomUUID(), p_raw_text: rawText, p_occurred_on: occurredOn, p_capture_mode: "note",
    p_role: null, p_scope: null, p_outcome: null, p_experience_id: null, p_project_id: null,
  } as unknown as Database["public"]["Functions"]["create_activity_idempotent"]["Args"]);
  const id = result.data?.[0]?.activity_id;
  if (result.error || !id) throw new Error("Evidence Activity fixture setup failed.");
  return id;
}

async function createAchievement(owner: Client, activityId: string): Promise<string> {
  const result = await owner.rpc("create_achievement_idempotent", {
    p_operation_key: randomUUID(), p_activity_id: activityId, p_project_id: null, p_experience_id: null,
  } as unknown as Database["public"]["Functions"]["create_achievement_idempotent"]["Args"]);
  const id = result.data?.[0]?.achievement_id;
  if (result.error || !id) throw new Error("Evidence Achievement fixture setup failed.");
  return id;
}

function evidenceRecord(id: string, filename: string, status: EvidencePublicRecord["status"], revision = 1): EvidencePublicRecord {
  const timestamp = "2026-09-26T00:00:00.000Z";
  return {
    id, filename, contentType: "application/pdf", bytes: TEST_PDF.byteLength, status, revision,
    reservationExpiresAt: status === "uploading" ? "2026-09-26T00:15:00.000Z" : null,
    createdAt: timestamp, updatedAt: timestamp, failureCode: status === "failed" ? "SCAN_FAILED" : null,
  };
}

function publicResponse(item: EvidencePublicRecord) {
  return { status: 200, contentType: "application/json", body: JSON.stringify(item) };
}

test.describe("Evidence API & UI", () => {
  let apiUser: User;
  let uiUser: User;

  test.beforeAll(async () => {
    apiUser = await createUser("evidence-http", { name: "Evidence HTTP", timezone: "Asia/Bangkok", emailPrefix: "evidence" });
    uiUser = await createUser("evidence-ui", { name: "Evidence UI owner", timezone: "Asia/Bangkok", emailPrefix: "evidence" });
  });

  test.afterAll(async () => {
    await removeUsers([apiUser, uiUser].filter(Boolean));
  });

  test("authenticated evidence HTTP endpoints enforce quarantine, ownership and CSRF", async ({ context }, testInfo) => {
    const baseURL = String(testInfo.project.use.baseURL);
    const projectId = await createProject(apiUser.client, "Evidence HTTP parent");
    const activityId = await createActivity(apiUser.client, "Evidence HTTP move source", "2026-09-26");
    const achievementId = await createAchievement(apiUser.client, activityId);

    const state = await storageStateFor(context.browser()!, apiUser, baseURL);
    await context.addCookies(state.cookies);

    const payload = Buffer.from("%PDF-1.7\nfixture\n%%EOF\n");
    const input = { parentKind: "project", parentId: projectId, filename: "fixture.pdf", contentType: "application/pdf", expectedBytes: payload.length, idempotencyKey: randomUUID(), expectedRevision: 1 };
    const csrf = await context.request.post("/api/evidence", { headers: { origin: "https://foreign.test" }, data: input });
    expect(csrf.status()).toBe(400);

    const headers = { origin: baseURL };
    const reserved = await context.request.post("/api/evidence", { headers, data: input });
    expect(reserved.status()).toBe(200);
    const file = await reserved.json();
    expect(file.status).toBe("uploading");
    expect(file.objectKey).toBeUndefined();
    expect((await context.request.post(`/api/evidence/${file.id}/download`, { headers })).status()).toBe(404);

    const uploaded = await context.request.put(`/api/evidence/${file.id}/upload`, {
      headers: { ...headers, "content-type": "application/pdf", "x-expected-revision": "1" }, data: payload,
    });
    expect(uploaded.status()).toBe(200);
    expect((await uploaded.json()).status).toBe("scanning");
    await drainEvidenceWorker();

    const ready = await (await context.request.get(`/api/evidence/${file.id}`)).json();
    expect(ready.status).toBe("ready");
    const signed = await context.request.post(`/api/evidence/${file.id}/download`, { headers });
    expect(signed.status()).toBe(200);
    const signedBody = await signed.json();
    expect(signedBody.expiresInSeconds).toBe(300);
    const download = await context.request.get(signedBody.url);
    expect(download.headers()["content-disposition"]).toContain("attachment");
    expect(await download.body()).toEqual(payload);

    expect((await context.request.delete(`/api/evidence/${file.id}`, { headers, data: { expectedRevision: ready.revision } })).status()).toBe(200);
    expect((await context.request.post(`/api/evidence/${file.id}/download`, { headers })).status()).toBe(404);
    await drainEvidenceWorker();

    const moveInput = { ...input, parentKind: "activity", parentId: activityId, filename: "move.pdf", idempotencyKey: randomUUID() };
    const moveReserved = await context.request.post("/api/evidence", { headers, data: moveInput });
    expect(moveReserved.status()).toBe(200);
    const moveFile = await moveReserved.json();
    expect((await context.request.put(`/api/evidence/${moveFile.id}/upload`, {
      headers: { ...headers, "content-type": "application/pdf", "x-expected-revision": String(moveFile.revision) }, data: payload,
    })).status()).toBe(200);
    await drainEvidenceWorker();

    const activityList = await context.request.get(`/api/evidence?parentKind=activity&parentId=${activityId}`);
    const activityListBody = await activityList.json();
    expect(activityList.status(), JSON.stringify(activityListBody)).toBe(200);
    expect(activityListBody.items).toHaveLength(1);
    expect(activityListBody.items[0]).toMatchObject({ id: moveFile.id, status: "ready" });
    expect(activityListBody.items[0].objectKey).toBeUndefined();

    const moved = await context.request.post(`/api/evidence/${moveFile.id}/move`, {
      headers,
      data: { targetAchievementId: achievementId, expectedRevision: activityListBody.items[0].revision, expectedTargetRevision: 1 },
    });
    expect(moved.status()).toBe(200);
    const movedBody = await moved.json();
    expect(movedBody).toMatchObject({ id: moveFile.id, status: "ready" });
    expect((await (await context.request.get(`/api/evidence?parentKind=activity&parentId=${activityId}`)).json()).items).toEqual([]);
    expect((await (await context.request.get(`/api/evidence?parentKind=achievement&parentId=${achievementId}`)).json()).items).toMatchObject([{ id: moveFile.id, status: "ready" }]);

    const movedSigned = await (await context.request.post(`/api/evidence/${moveFile.id}/download`, { headers })).json();
    expect(await (await context.request.get(movedSigned.url)).body()).toEqual(payload);
    expect((await context.request.delete(`/api/evidence/${moveFile.id}`, { headers, data: { expectedRevision: movedBody.revision } })).status()).toBe(200);
    await drainEvidenceWorker();
    expect((await context.request.get(`/api/evidence/${moveFile.id}`)).status()).toBe(404);
    expect([400, 404]).toContain((await context.request.get(movedSigned.url)).status());
  });

  test("Evidence lifecycle controls work on Activity, Achievement, and Project hosts", async ({ page }, testInfo) => {
    const baseURL = String(testInfo.project.use.baseURL);
    const state = await storageStateFor(page.context().browser()!, uiUser, baseURL);
    await page.context().addCookies(state.cookies);

    const activityId = await createActivity(uiUser.client, "Evidence UI host fixture", "2026-09-20");
    const projectId = await createProject(uiUser.client, "Evidence UI project");
    const achievementId = await createAchievement(uiUser.client, activityId);

    const movedId = randomUUID();
    const failedId = randomUUID();
    const pendingId = randomUUID();
    const longUnicodeFilename = "研究報告_".repeat(12) + "成果証明.pdf";
    const projectFile = evidenceRecord(randomUUID(), longUnicodeFilename, "ready");
    const activityItems: EvidencePublicRecord[] = [
      evidenceRecord(movedId, "Ready-movable-evidence.pdf", "ready"),
      evidenceRecord(failedId, "retry dossier résumé.pdf", "failed"),
      evidenceRecord(pendingId, "pending scan.pdf", "scanning"),
    ];
    const byParent = new Map<string, EvidencePublicRecord[]>([[activityId, activityItems], [achievementId, []], [projectId, [projectFile]]]);
    const parentByItem = new Map<string, string>([[movedId, activityId], [failedId, activityId], [pendingId, activityId], [projectFile.id, projectId]]);
    const reservationKeys: string[] = [];
    const reservationIds: string[] = [];
    const deletes: string[] = [];
    const moves: Array<{ itemId: string; targetId: string; itemRevision: number; targetRevision: number }> = [];
    let holdNextUpload = false;
    let notifyHeldUpload: () => void = () => {};
    let releaseHeldUpload: () => void = () => {};
    let heldUploadStarted: Promise<void> = Promise.resolve();
    let heldUploadGate: Promise<void> = Promise.resolve();

    await page.route("**/api/evidence**", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const parts = url.pathname.split("/").filter(Boolean);
      if (parts.length === 2 && request.method() === "GET") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ items: byParent.get(url.searchParams.get("parentId") ?? "") ?? [] }) });
        return;
      }
      if (parts.length === 2 && request.method() === "POST") {
        const input = request.postDataJSON() as { parentId: string; filename: string; idempotencyKey: string };
        const id = randomUUID();
        reservationKeys.push(input.idempotencyKey);
        reservationIds.push(id);
        const reserved = evidenceRecord(id, input.filename, "uploading");
        parentByItem.set(id, input.parentId);
        byParent.set(input.parentId, [reserved, ...(byParent.get(input.parentId) ?? [])]);
        await route.fulfill(publicResponse(reserved));
        return;
      }
      const itemId = parts[2];
      const action = parts[3];
      const parentId = itemId ? parentByItem.get(itemId) : undefined;
      const record = itemId && parentId ? (byParent.get(parentId) ?? []).find((item) => item.id === itemId) : undefined;
      if (parts[0] === "api" && parts[1] === "evidence" && request.method() === "PUT" && action === "upload" && itemId && parentId && record) {
        if (holdNextUpload) {
          holdNextUpload = false;
          notifyHeldUpload();
          await heldUploadGate;
        }
        const scanning = { ...record, status: "scanning" as const, reservationExpiresAt: null, revision: record.revision + 1 };
        byParent.set(parentId, (byParent.get(parentId) ?? []).map((item) => item.id === itemId ? scanning : item));
        await route.fulfill(publicResponse(scanning));
        return;
      }
      if (parts.length === 3 && request.method() === "DELETE" && itemId && parentId && record) {
        deletes.push(itemId);
        const deleting = { ...record, status: "deleting" as const, revision: record.revision + 1 };
        byParent.set(parentId, (byParent.get(parentId) ?? []).map((item) => item.id === itemId ? deleting : item));
        await route.fulfill(publicResponse(deleting));
        return;
      }
      if (request.method() === "POST" && action === "move" && itemId && parentId && record) {
        const input = request.postDataJSON() as { targetAchievementId: string; expectedRevision: number; expectedTargetRevision: number };
        moves.push({ itemId, targetId: input.targetAchievementId, itemRevision: input.expectedRevision, targetRevision: input.expectedTargetRevision });
        byParent.set(parentId, (byParent.get(parentId) ?? []).filter((item) => item.id !== itemId));
        const updated = { ...record, revision: record.revision + 1 };
        byParent.set(input.targetAchievementId, [updated, ...(byParent.get(input.targetAchievementId) ?? [])]);
        parentByItem.set(itemId, input.targetAchievementId);
        await route.fulfill(publicResponse(updated));
        return;
      }
      if (request.method() === "POST" && action === "download") {
        await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ url: "https://files.invalid/evidence.pdf" }) });
        return;
      }
      await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ code: "NOT_FOUND" }) });
    });

    const activityUrl = "/activity/" + activityId + "?returnTo=%2Factivity";
    const projectUrl = "/projects/" + projectId + "?returnTo=%2Fprojects";
    const achievementUrl = "/achievements/" + achievementId + "?returnTo=%2Fachievements";

    await page.goto(activityUrl);
    await expect(page.getByText("Ready-movable-evidence.pdf", { exact: true })).toBeVisible();
    await expect(page.getByText("Security check in progress", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Download pending scan.pdf", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Move pending scan.pdf to Untitled draft", exact: true })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Download retry dossier résumé.pdf", exact: true })).toHaveCount(0);

    await page.getByRole("button", { name: "Choose retry dossier résumé.pdf again to retry", exact: true }).click();
    await page.locator('input[type="file"]').setInputFiles({ name: "retry replacement.pdf", mimeType: "application/pdf", buffer: TEST_PDF });
    await expect(page.getByText("Security check in progress", { exact: true }).nth(1)).toBeVisible();
    expect(reservationKeys).toHaveLength(1);
    const retryKey = reservationKeys[0];
    const retryId = reservationIds[0];
    expect(retryKey).toBeTruthy();
    expect(retryId).not.toBe(failedId);

    const removeFailed = page.getByRole("button", { name: "Remove retry dossier résumé.pdf", exact: true });
    await removeFailed.focus();
    await page.keyboard.press("Enter");
    const confirm = page.getByRole("button", { name: "Remove file", exact: true });
    await expect(confirm).toBeFocused();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(removeFailed).toBeFocused();
    expect(deletes).toHaveLength(0);
    await removeFailed.press("Enter");
    await page.getByRole("button", { name: "Remove file", exact: true }).click();
    await expect(page.getByText("Removing", { exact: true })).toBeVisible();
    expect(deletes).toContain(failedId);

    holdNextUpload = true;
    heldUploadStarted = new Promise((resolve) => { notifyHeldUpload = resolve; });
    heldUploadGate = new Promise((resolve) => { releaseHeldUpload = resolve; });
    await page.getByRole("button", { name: "Add file", exact: true }).click();
    await page.locator('input[type="file"]').setInputFiles({ name: "new scan.pdf", mimeType: "application/pdf", buffer: TEST_PDF });
    await heldUploadStarted;
    await expect(page.getByText("Uploading", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Download new scan.pdf", exact: true })).toHaveCount(0);
    releaseHeldUpload();
    await expect(page.getByText("Upload received. The file will be available after its security check.", { exact: true })).toBeVisible();
    const uploadId = reservationIds[1]!;
    const uploadKey = reservationKeys[1]!;
    expect(uploadId).not.toBe(retryId);
    expect(uploadKey).not.toBe(retryKey);
    await expect(page.getByRole("button", { name: "Download new scan.pdf", exact: true })).toHaveCount(0);

    byParent.set(activityId, (byParent.get(activityId) ?? []).map((item) => item.id === uploadId ? { ...item, status: "ready", revision: item.revision + 1 } : item));
    await page.getByRole("button", { name: "Refresh evidence", exact: true }).click();
    const moveButton = page.getByRole("button", { name: "Move new scan.pdf to Untitled draft", exact: true });
    await expect(moveButton).toBeVisible();
    await expect(page.getByRole("button", { name: "Download new scan.pdf", exact: true })).toBeVisible();
    await moveButton.click();
    await expect(page.getByText("File moved to Untitled draft.", { exact: true })).toBeVisible();
    expect(moves).toEqual([{ itemId: uploadId, targetId: achievementId, itemRevision: 3, targetRevision: 1 }]);

    await page.goto(projectUrl);
    await expect(page.getByText(longUnicodeFilename, { exact: true })).toBeVisible();
    await page.goto(achievementUrl);
    await expect(page.getByText("new scan.pdf", { exact: true })).toBeVisible();
    await expect(page.getByText(longUnicodeFilename, { exact: true })).toHaveCount(0);
    await expectNoWcagViolations(page, testInfo, "evidence-achievement-detail");

    for (const route of [activityUrl, projectUrl, achievementUrl]) {
      for (const width of [360, 1440] as const) {
        for (const theme of ["light", "dark"] as const) {
          await page.setViewportSize({ width, height: width < 500 ? 840 : 960 });
          await page.goto(route);
          await page.locator(".evidence-attachments").waitFor();
          await page.evaluate((value) => { document.documentElement.dataset.theme = value; }, theme);
          await expectNoOverflow(page, `${route} ${width}px ${theme}`);
        }
      }
    }
  });
});
