import { describe, expect, it, vi } from "vitest";

import type { StorageAdapter } from "@/server/storage/adapter";
import { PRIVATE_STORAGE_BUCKET } from "@/server/storage/constants";
import { createStorageObjectKey, formatStorageObjectKey, parseStorageObjectKey } from "@/server/storage/object-key";
import { createPrivateStorageService, PrivateStorageError } from "@/server/storage/private-storage-service";
import { SupabaseStorageAdapter } from "@/server/storage/supabase-storage-adapter";

const ownerA = "11111111-1111-4111-8111-111111111111";
const ownerB = "22222222-2222-4222-8222-222222222222";
const objectA = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const importKeyA = formatStorageObjectKey(ownerA, "import", objectA);
const exportKeyA = formatStorageObjectKey(ownerA, "export", objectA);
const validImportMetadata = {
  bucketId: PRIVATE_STORAGE_BUCKET,
  objectKey: importKeyA,
  size: 12,
  contentType: "application/pdf",
};
const validExportMetadata = {
  bucketId: PRIVATE_STORAGE_BUCKET,
  objectKey: exportKeyA,
  size: 12,
  contentType: "application/pdf",
};

function createAdapter(metadata: typeof validImportMetadata | null = validImportMetadata, overrides: Partial<StorageAdapter> = {}) {
  return {
    getObjectMetadata: vi.fn(async () => metadata),
    uploadObject: vi.fn(async () => undefined),
    createSignedDownloadUrl: vi.fn(async (..._args: unknown[]) => "http://storage.local/signed/download"),
    removeObject: vi.fn(async () => undefined),
    ...overrides,
  } satisfies StorageAdapter;
}

function errorCode(error: unknown) {
  return error instanceof PrivateStorageError ? error.code : null;
}

describe("private storage service", () => {
  it("denies generic evidence signing and deletion before provider access", async () => {
    const adapter = createAdapter();
    const service = createPrivateStorageService(adapter, async () => ({ id: ownerA }));
    const evidenceKey = formatStorageObjectKey(ownerA, "evidence", objectA);
    await expect(service.issueDownload(evidenceKey)).rejects.toMatchObject({ code: "STORAGE_OBJECT_UNAVAILABLE" });
    await expect(service.deleteObject(evidenceKey)).rejects.toMatchObject({ code: "STORAGE_OBJECT_UNAVAILABLE" });
    expect(adapter.getObjectMetadata).not.toHaveBeenCalled();
    expect(adapter.createSignedDownloadUrl).not.toHaveBeenCalled();
    expect(adapter.removeObject).not.toHaveBeenCalled();
  });

  it("uses the session actor and requests a default 300 second download", async () => {
    const adapter = createAdapter();
    const service = createPrivateStorageService(adapter, async () => ({ id: ownerA }));

    await expect(service.issueDownload(importKeyA)).resolves.toEqual({
      url: "http://storage.local/signed/download",
      expiresInSeconds: 300,
    });
    expect(adapter.getObjectMetadata).toHaveBeenCalledWith(importKeyA);
    expect(adapter.createSignedDownloadUrl).toHaveBeenCalledWith(importKeyA, 300);
  });

  it("does not call the provider for a foreign owner's key", async () => {
    const adapter = createAdapter();
    const service = createPrivateStorageService(adapter, async () => ({ id: ownerB }));

    await expect(service.issueDownload(importKeyA)).rejects.toSatisfy(
      (error: unknown) => errorCode(error) === "STORAGE_OBJECT_UNAVAILABLE",
    );
    expect(adapter.getObjectMetadata).not.toHaveBeenCalled();
    expect(adapter.createSignedDownloadUrl).not.toHaveBeenCalled();
  });

  it("uses the same safe error for missing and foreign objects", async () => {
    const missingAdapter = createAdapter(null);
    const missingService = createPrivateStorageService(missingAdapter, async () => ({ id: ownerA }));

    const missingError = await missingService.issueDownload(importKeyA).catch((error: unknown) => error);
    const foreignAdapter = createAdapter();
    const foreignService = createPrivateStorageService(foreignAdapter, async () => ({ id: ownerB }));
    const foreignError = await foreignService.issueDownload(importKeyA).catch((error: unknown) => error);

    expect(errorCode(missingError)).toBe("STORAGE_OBJECT_UNAVAILABLE");
    expect(errorCode(foreignError)).toBe("STORAGE_OBJECT_UNAVAILABLE");
    expect(foreignAdapter.getObjectMetadata).not.toHaveBeenCalled();
  });

  it.each([0, 301, 1.5, Number.NaN])("rejects unsafe expiry %s before provider access", async (ttl) => {
    const adapter = createAdapter();
    const service = createPrivateStorageService(adapter, async () => ({ id: ownerA }));

    await expect(service.issueDownload(importKeyA, ttl)).rejects.toSatisfy(
      (error: unknown) => errorCode(error) === "STORAGE_TTL_INVALID",
    );
    expect(adapter.getObjectMetadata).not.toHaveBeenCalled();
    expect(adapter.createSignedDownloadUrl).not.toHaveBeenCalled();
  });

  it("rejects missing, malformed, unsupported, or mismatched provider metadata", async () => {
    const invalidMetadata = [
      { ...validImportMetadata, size: -1 },
      { ...validImportMetadata, size: 12.5 },
      { ...validImportMetadata, size: undefined },
      { ...validImportMetadata, contentType: "text/plain" },
      { ...validImportMetadata, objectKey: `${ownerA}/evidence/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb` },
      { ...validImportMetadata, bucketId: "public" },
    ];

    for (const metadata of invalidMetadata) {
      const adapter = createAdapter(validImportMetadata, {
        getObjectMetadata: vi.fn(async () => metadata as typeof validImportMetadata),
      });
      const service = createPrivateStorageService(adapter, async () => ({ id: ownerA }));

      await expect(service.issueDownload(importKeyA)).rejects.toSatisfy(
        (error: unknown) => errorCode(error) === "STORAGE_METADATA_INVALID",
      );
      expect(adapter.createSignedDownloadUrl).not.toHaveBeenCalled();
    }
  });

  it("maps provider failures to a safe error with a correlation ID", async () => {
    const adapter = createAdapter(validImportMetadata, {
      getObjectMetadata: vi.fn(async () => {
        throw new Error("provider-secret-and-object-details");
      }),
    });
    const service = createPrivateStorageService(adapter, async () => ({ id: ownerA }));

    const error = await service.issueDownload(importKeyA).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(PrivateStorageError);
    expect(errorCode(error)).toBe("STORAGE_PROVIDER_UNAVAILABLE");
    expect((error as Error).message).not.toContain("provider-secret");
    expect((error as PrivateStorageError).correlationId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it("authorizes deletion through the same owner and metadata checks", async () => {
    const adapter = createAdapter();
    const service = createPrivateStorageService(adapter, async () => ({ id: ownerA }));

    await expect(service.deleteObject(importKeyA)).resolves.toBeUndefined();
    expect(adapter.removeObject).toHaveBeenCalledWith(importKeyA);
  });
});

describe("T22 storage adapter download options", () => {
  function signingClient() {
    const createSignedUrl = vi.fn(async (..._args: unknown[]) => ({ data: { signedUrl: "http://storage.local/signed" }, error: null }));
    const from = vi.fn(() => ({ createSignedUrl }));
    return { adapter: new SupabaseStorageAdapter({ storage: { from } } as never), createSignedUrl, from };
  }

  it("keeps the default of a plain attachment: exactly two arguments plus { download: true }", async () => {
    const { adapter, createSignedUrl, from } = signingClient();
    await expect(adapter.createSignedDownloadUrl(exportKeyA, 300)).resolves.toBe("http://storage.local/signed");
    expect(from).toHaveBeenCalledWith(PRIVATE_STORAGE_BUCKET);
    expect(createSignedUrl).toHaveBeenCalledWith(exportKeyA, 300, { download: true });
  });

  it("treats an explicit attachment without a name like the default", async () => {
    const { adapter, createSignedUrl } = signingClient();
    await adapter.createSignedDownloadUrl(exportKeyA, 300, { disposition: "attachment" });
    expect(createSignedUrl).toHaveBeenCalledWith(exportKeyA, 300, { download: true });
    await adapter.createSignedDownloadUrl(exportKeyA, 300, {});
    expect(createSignedUrl).toHaveBeenLastCalledWith(exportKeyA, 300, { download: true });
  });

  it("names an attachment with a generic file name", async () => {
    const { adapter, createSignedUrl } = signingClient();
    await adapter.createSignedDownloadUrl(exportKeyA, 300, { disposition: "attachment", filename: "WorkPulse-CV-2026-10-07.pdf" });
    expect(createSignedUrl).toHaveBeenCalledWith(exportKeyA, 300, { download: "WorkPulse-CV-2026-10-07.pdf" });
  });

  it("signs an inline URL without any download option, and ignores a file name there", async () => {
    const { adapter, createSignedUrl } = signingClient();
    await adapter.createSignedDownloadUrl(exportKeyA, 300, { disposition: "inline" });
    expect(createSignedUrl).toHaveBeenLastCalledWith(exportKeyA, 300);
    await adapter.createSignedDownloadUrl(exportKeyA, 300, { disposition: "inline", filename: "WorkPulse-CV.pdf" });
    expect(createSignedUrl).toHaveBeenLastCalledWith(exportKeyA, 300);
  });

  it("refuses an unsafe file name before asking the provider", async () => {
    const { adapter, createSignedUrl } = signingClient();
    for (const filename of ["", "cv.pdf ", "../cv.pdf", "a/b.pdf", "a\\b.pdf", "Ani Contoh.pdf", "Aniç.pdf", "cv.docx", "cv.PDF", `${"a".repeat(81)}.pdf`, "x\r\nSet-Cookie: a=b.pdf", ".pdf"]) {
      await expect(adapter.createSignedDownloadUrl(exportKeyA, 300, { disposition: "attachment", filename }), JSON.stringify(filename)).rejects.toMatchObject({ name: "StorageAdapterUnavailableError" });
    }
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it("accepts the longest and the shortest safe names", async () => {
    const { adapter } = signingClient();
    await expect(adapter.createSignedDownloadUrl(exportKeyA, 300, { disposition: "attachment", filename: `${"a".repeat(80)}.pdf` })).resolves.toBeTruthy();
    await expect(adapter.createSignedDownloadUrl(exportKeyA, 300, { disposition: "attachment", filename: "a.pdf" })).resolves.toBeTruthy();
  });
});

describe("T22 private storage service download options", () => {
  const serviceFor = (adapter: StorageAdapter, owner = ownerA) => createPrivateStorageService(adapter, async () => ({ id: owner }));

  it("passes no third argument to the adapter when the caller gives no options (older callers are unchanged)", async () => {
    const adapter = createAdapter(validExportMetadata);
    await serviceFor(adapter).issueDownload(exportKeyA);
    expect(adapter.createSignedDownloadUrl).toHaveBeenCalledWith(exportKeyA, 300);
    await serviceFor(adapter).issueDownload(exportKeyA, 120);
    expect(adapter.createSignedDownloadUrl).toHaveBeenLastCalledWith(exportKeyA, 120);
  });

  it("forwards the disposition and file name", async () => {
    const adapter = createAdapter(validExportMetadata);
    await expect(serviceFor(adapter).issueDownload(exportKeyA, 300, { disposition: "attachment", filename: "WorkPulse-CV-2026-10-07.pdf" }))
      .resolves.toEqual({ url: "http://storage.local/signed/download", expiresInSeconds: 300 });
    expect(adapter.createSignedDownloadUrl).toHaveBeenCalledWith(exportKeyA, 300, { disposition: "attachment", filename: "WorkPulse-CV-2026-10-07.pdf" });
    await serviceFor(adapter).issueDownload(exportKeyA, 300, { disposition: "inline" });
    expect(adapter.createSignedDownloadUrl).toHaveBeenLastCalledWith(exportKeyA, 300, { disposition: "inline" });
  });

  it("rejects an invalid file name or disposition before any provider access", async () => {
    const adapter = createAdapter(validExportMetadata);
    const service = serviceFor(adapter);
    await expect(service.issueDownload(exportKeyA, 300, { filename: "Ani Contoh.pdf" })).rejects.toMatchObject({ code: "STORAGE_DOWNLOAD_OPTIONS_INVALID" });
    await expect(service.issueDownload(exportKeyA, 300, { filename: "../x.pdf" })).rejects.toMatchObject({ code: "STORAGE_DOWNLOAD_OPTIONS_INVALID" });
    await expect(service.issueDownload(exportKeyA, 300, { disposition: "download" as never })).rejects.toMatchObject({ code: "STORAGE_DOWNLOAD_OPTIONS_INVALID" });
    expect(adapter.getObjectMetadata).not.toHaveBeenCalled();
    expect(adapter.createSignedDownloadUrl).not.toHaveBeenCalled();
  });

  it("still enforces the 300 second ceiling and the owner check with options present", async () => {
    const adapter = createAdapter(validExportMetadata);
    await expect(serviceFor(adapter).issueDownload(exportKeyA, 301, { disposition: "inline" })).rejects.toMatchObject({ code: "STORAGE_TTL_INVALID" });
    await expect(serviceFor(adapter).issueDownload(exportKeyA, 0, { disposition: "inline" })).rejects.toMatchObject({ code: "STORAGE_TTL_INVALID" });
    await expect(serviceFor(adapter, ownerB).issueDownload(exportKeyA, 300, { disposition: "inline" }))
      .rejects.toMatchObject({ code: "STORAGE_OBJECT_UNAVAILABLE" });
    expect(adapter.createSignedDownloadUrl).not.toHaveBeenCalled();
  });
});

describe("private storage object keys", () => {
  it("builds and parses an exact owner/category/object UUID key", () => {
    const key = formatStorageObjectKey(ownerA, "evidence", objectA);

    expect(key).toBe(`${ownerA}/evidence/${objectA}`);
    expect(parseStorageObjectKey(key)).toEqual({
      ownerId: ownerA,
      category: "evidence",
      objectId: objectA,
    });
  });

  it("generates a fresh canonical UUID for a new object", () => {
    const key = createStorageObjectKey(ownerA, "import");

    expect(parseStorageObjectKey(key)).toMatchObject({ ownerId: ownerA, category: "import" });
    expect(parseStorageObjectKey(key)?.objectId).toMatch(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/,
    );
  });

  it.each([
    `${ownerA}/evidence`,
    `${ownerA}/evidence/${objectA}/extra`,
    `${ownerA}/unknown/${objectA}`,
    `${ownerA}/evidence/../${objectA}`,
    `${ownerA}/evidence/%2F${objectA}`,
    `${ownerA}/evidence/${objectA}?download=1`,
    `${ownerA}/evidence/${objectA}#fragment`,
    `${ownerA}/evidence/${objectA}.pdf`,
    `11111111-1111-4111-8111-11111111111A/evidence/${objectA}`,
    `${ownerA}\\evidence\\${objectA}`,
  ])("rejects non-canonical key %s", (key) => {
    expect(parseStorageObjectKey(key)).toBeNull();
  });

  it("rejects malformed UUIDs when building a key", () => {
    expect(() => formatStorageObjectKey("not-an-id", "evidence", objectA)).toThrow(
      "Storage object key is invalid",
    );
    expect(() => formatStorageObjectKey(ownerA, "evidence", "Aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")).toThrow(
      "Storage object key is invalid",
    );
  });
});
