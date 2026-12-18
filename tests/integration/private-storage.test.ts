import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { SupabaseStorageAdapter } from "@/server/storage/supabase-storage-adapter";
import { PRIVATE_STORAGE_BUCKET } from "@/server/storage/constants";
import { createStorageObjectKey } from "@/server/storage/object-key";
import { createPrivateStorageService, PrivateStorageError } from "@/server/storage/private-storage-service";
import { createAccount, getAdmin, required as requireResult, setupHarness, teardownHarness, type Client } from "./support/harness";

let adminClient: Client | null = null;
let ownerClient: Client | null = null;
let otherClient: Client | null = null;
let ownerId: string | null = null;
let otherId: string | null = null;
const createdObjectKeys: string[] = [];

function readErrorCode(error: unknown): string | null {
  return error instanceof PrivateStorageError ? error.code : null;
}

describe("local private Storage integration", () => {
  beforeAll(async () => {
    setupHarness();
    adminClient = getAdmin();
    const ownerAcc = await createAccount("owner", { onboard: false, prefix: "storage" });
    const otherAcc = await createAccount("other", { onboard: false, prefix: "storage" });
    ownerId = ownerAcc.id;
    otherId = otherAcc.id;
    ownerClient = ownerAcc.client;
    otherClient = otherAcc.client;
  });

  afterAll(async () => {
    if (adminClient && createdObjectKeys.length > 0) {
      await adminClient.storage.from(PRIVATE_STORAGE_BUCKET).remove(createdObjectKeys);
    }
    await teardownHarness();
  });

  it("authorizes two accounts, returns an attachment URL, blocks direct access, and enforces expiry", async () => {
    if (!adminClient || !ownerClient || !otherClient || !ownerId || !otherId) {
      throw new Error("Local storage integration clients are unavailable");
    }

    const ownerUserResult = await ownerClient.auth.getUser();
    const ownerUser = requireResult(ownerUserResult.data.user, ownerUserResult.error, "owner session lookup");
    expect(ownerUser.id).toBe(ownerId);

    // T10 evidence authorization is exercised by the evidence integration suite.
    // This foundation test deliberately uses the independent import category.
    const objectKey = createStorageObjectKey(ownerId, "import");
    const fixture = Buffer.from("%PDF-1.7\nWorkPulse storage test fixture\n%%EOF\n");
    const cleanupKeys: string[] = [];

    try {
      const upload = await adminClient.storage.from(PRIVATE_STORAGE_BUCKET).upload(objectKey, fixture, {
        contentType: "application/pdf",
        upsert: false,
      });
      if (upload.error) throw new Error("Local storage integration setup failed: privileged fixture upload");
      cleanupKeys.push(objectKey);
      createdObjectKeys.push(objectKey);

      const ownerService = createPrivateStorageService(
        new SupabaseStorageAdapter(adminClient),
        async () => ({ id: ownerUser.id }),
      );

      const issued = await ownerService.issueDownload(objectKey, 3);
      expect(issued.expiresInSeconds).toBe(3);
      const usableResponse = await fetch(issued.url, { cache: "no-store" });
      expect(usableResponse.ok).toBe(true);
      expect(usableResponse.headers.get("content-disposition")?.toLowerCase()).toContain("attachment");
      expect(Buffer.from(await usableResponse.arrayBuffer()).equals(fixture)).toBe(true);

      const otherUserResult = await otherClient.auth.getUser();
      const otherUser = requireResult(otherUserResult.data.user, otherUserResult.error, "second session lookup");
      expect(otherUser.id).toBe(otherId);

      const otherService = createPrivateStorageService(
        new SupabaseStorageAdapter(adminClient),
        async () => ({ id: otherUser.id }),
      );
      const foreignError = await otherService.issueDownload(objectKey).catch((error: unknown) => error);
      expect(readErrorCode(foreignError)).toBe("STORAGE_OBJECT_UNAVAILABLE");

      const ownerDirectSigning = await ownerClient.storage
        .from(PRIVATE_STORAGE_BUCKET)
        .createSignedUrl(objectKey, 3600);
      expect(ownerDirectSigning.error).not.toBeNull();

      const foreignDirectSigning = await otherClient.storage
        .from(PRIVATE_STORAGE_BUCKET)
        .createSignedUrl(objectKey, 3600);
      expect(foreignDirectSigning.error).not.toBeNull();

      await ownerClient.storage.from(PRIVATE_STORAGE_BUCKET).remove([objectKey]);
      const afterOwnerDelete = await adminClient.storage.from(PRIVATE_STORAGE_BUCKET).info(objectKey);
      expect(afterOwnerDelete.error).toBeNull();
      expect(afterOwnerDelete.data?.name).toBe(objectKey);

      await otherClient.storage.from(PRIVATE_STORAGE_BUCKET).remove([objectKey]);
      const afterForeignDelete = await adminClient.storage.from(PRIVATE_STORAGE_BUCKET).info(objectKey);
      expect(afterForeignDelete.error).toBeNull();
      expect(afterForeignDelete.data?.name).toBe(objectKey);

      const unauthorizedObjectKey = createStorageObjectKey(ownerId, "evidence");
      const directUpload = await ownerClient.storage.from(PRIVATE_STORAGE_BUCKET).upload(
        unauthorizedObjectKey,
        fixture,
        { contentType: "application/pdf", upsert: false },
      );
      expect(directUpload.error).not.toBeNull();
      if (!directUpload.error) {
        cleanupKeys.push(unauthorizedObjectKey);
        createdObjectKeys.push(unauthorizedObjectKey);
      }

      const publicUrl = adminClient.storage.from(PRIVATE_STORAGE_BUCKET).getPublicUrl(objectKey).data.publicUrl;
      const publicResponse = await fetch(publicUrl, { cache: "no-store" });
      expect(publicResponse.ok).toBe(false);

      await new Promise((resolve) => setTimeout(resolve, 3_500));
      const expiredResponse = await fetch(issued.url, { cache: "no-store" });
      expect(expiredResponse.ok).toBe(false);
    } finally {
      for (const key of cleanupKeys) {
        const removal = await adminClient.storage.from(PRIVATE_STORAGE_BUCKET).remove([key]);
        if (removal.error) throw new Error("Local storage integration fixture cleanup failed");
        const index = createdObjectKeys.indexOf(key);
        if (index >= 0) createdObjectKeys.splice(index, 1);
      }
    }
  });
});
