import { Buffer } from "node:buffer";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
vi.mock("@/features/project/actions", () => ({ createProjectAction: vi.fn(), updateProjectAction: vi.fn() }));

import { ProjectCursorError, decodeProjectCursor, encodeProjectCursor } from "@/domain/project/project-cursor";
import { formatProjectDatePart, formatProjectDateRange, projectExperienceLabel, projectNeedsOutcome } from "@/domain/project/project-display";
import { projectListHref, readProjectQuery } from "@/domain/routes/project-filters";
import { ProjectForm } from "@/features/project/project-form";
import { normalizeProjectInput } from "@/features/project/project-service";
import { projectCreateSchema, projectUpdateSchema } from "@/features/project/schemas";

describe("Project keyset cursor", () => {
  const cursor = {
    updatedAt: "2026-09-20T12:00:00.000Z",
    id: "22222222-2222-4222-8222-222222222222",
  };

  it("round trips the versioned timestamp and UUID without exposing them plainly", () => {
    const token = encodeProjectCursor(cursor);
    expect(token).not.toContain(cursor.id);
    expect(decodeProjectCursor(token)).toEqual(cursor);
  });

  it("rejects malformed, tampered, unknown-field, and unsupported cursors", () => {
    expect(() => decodeProjectCursor("%%%")).toThrow(ProjectCursorError);
    expect(() => decodeProjectCursor("x".repeat(257))).toThrow(ProjectCursorError);

    for (const payload of [
      { version: 2, ...cursor },
      { version: 1, ...cursor, ownerId: "secret" },
      { version: 1, ...cursor, updatedAt: "not-a-date" },
    ]) {
      const token = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
      expect(() => decodeProjectCursor(token)).toThrow(ProjectCursorError);
    }
  });

  it("refuses invalid values at encode time", () => {
    expect(() => encodeProjectCursor({ ...cursor, id: "not-a-uuid" })).toThrow(ProjectCursorError);
    expect(() => encodeProjectCursor({ ...cursor, updatedAt: "not-a-date" })).toThrow(ProjectCursorError);
  });
});

describe("Project display rules", () => {
  it("renders year, month, day, and unknown dates without placeholder days", () => {
    expect(formatProjectDatePart("2024-01-01", "year", "en")).toBe("2024");
    expect(formatProjectDatePart("2024-02-01", "month", "en")).toMatch(/Feb 2024/);
    expect(formatProjectDatePart("2024-02-29", "day", "en")).toMatch(/Feb 29, 2024/);
    expect(formatProjectDatePart(null, null, "en")).toBeNull();
  });

  it("uses Date not set and Present as labels, and keeps standalone context explicit", () => {
    expect(formatProjectDateRange({ start_date: null, start_precision: null, end_date: null, end_precision: null, is_current: false }, "en", "Date not set", "Present")).toBe("Date not set");
    expect(formatProjectDateRange({ start_date: "2024-01-01", start_precision: "year", end_date: null, end_precision: null, is_current: true }, "en", "Date not set", "Present")).toBe("2024 – Present");
    expect(projectExperienceLabel(null, "Independent")).toBe("Independent");
    expect(projectNeedsOutcome({ status: "completed", outcome: null })).toBe(true);
    expect(projectNeedsOutcome({ status: "completed", outcome: "Shipped" })).toBe(false);
  });
});

describe("Project list filters", () => {
  const cursor = encodeProjectCursor({
    updatedAt: "2026-09-20T12:00:00.000Z",
    id: "22222222-2222-4222-8222-222222222222",
  });

  it("accepts only the status and cursor query contract", () => {
    expect(readProjectQuery({ status: "active", cursor })).toEqual({
      filters: { status: "active", outcome: "" },
      cursor,
      errors: {},
      isValid: true,
    });
    expect(readProjectQuery({ status: "paused" }).isValid).toBe(false);
    expect(readProjectQuery({ q: "search" }).errors.unknown).toBe(true);
    expect(readProjectQuery({ cursor: "tampered" }).errors.cursor).toBe("invalid");
  });

  it("serializes a stable list URL and drops the cursor when the filter changes", () => {
    expect(projectListHref({ status: "active", outcome: "" }, cursor)).toBe(`/projects?status=active&cursor=${cursor}`);
    expect(projectListHref({ status: "completed", outcome: "missing" })).toBe("/projects?status=completed&outcome=missing");
  });

  it("accepts only the missing outcome value and marks duplicate or invalid filters", () => {
    expect(readProjectQuery({ outcome: "missing" }).filters.outcome).toBe("missing");
    expect(readProjectQuery({ outcome: "x" }).errors.outcome).toBe("invalid");
    expect(readProjectQuery({ outcome: ["missing", "missing"] }).errors.outcome).toBe("invalid");
    expect(readProjectQuery({ outcome: "missing", unknown: "1" }).errors.unknown).toBe(true);
  });
});

describe("Project field validation", () => {
  const base = {
    title: "  Launch portfolio  ",
    description: "  A concise project description  ",
    userRole: null,
    outcome: null,
    status: "planned" as const,
    experienceId: null,
    startDate: "2024-01-01",
    startPrecision: "year" as const,
    endDate: null,
    endPrecision: null,
    isCurrent: false,
  };

  it("normalizes title whitespace and accepts standalone unknown-date projects", () => {
    const result = projectCreateSchema.safeParse({
      ...base,
      operationKey: randomUUID(),
      startDate: null,
      startPrecision: null,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.title).toBe("Launch portfolio");
      expect(result.data.experienceId).toBeNull();
    }
  });

  it("allows completed projects without an outcome", () => {
    const result = projectCreateSchema.safeParse({
      ...base,
      operationKey: randomUUID(),
      status: "completed",
      outcome: null,
    });
    expect(result.success).toBe(true);
  });

  it("keeps a valid completed end date while forcing the project to non-current", () => {
    const result = projectCreateSchema.safeParse({
      ...base,
      operationKey: randomUUID(),
      status: "completed",
      endDate: "2024-06-01",
      endPrecision: "month",
      isCurrent: false,
    });
    expect(result.success).toBe(true);
    if (result.success) {
      const normalized = normalizeProjectInput(result.data);
      expect(normalized.isCurrent).toBe(false);
      expect(normalized.endDate).toBe("2024-06-01");
      expect(normalized.endPrecision).toBe("month");
    }
  });

  it("rejects partial pairs, current end dates, and definite reversed ranges", () => {
    expect(projectCreateSchema.safeParse({ ...base, operationKey: randomUUID(), startDate: "2024-01-01", startPrecision: null }).success).toBe(false);
    expect(projectCreateSchema.safeParse({ ...base, operationKey: randomUUID(), isCurrent: true, endDate: "2024-02-01", endPrecision: "day" }).success).toBe(false);
    expect(projectCreateSchema.safeParse({ ...base, operationKey: randomUUID(), startDate: "2024-04-01", startPrecision: "day", endDate: "2024-03-01", endPrecision: "month" }).success).toBe(false);
  });

  it("enforces the same range contract for edits", () => {
    const result = projectUpdateSchema.safeParse({
      ...base,
      projectId: "22222222-2222-4222-8222-222222222222",
      expectedRevision: 2,
      startDate: "2024-01-01",
      startPrecision: "year",
      endDate: "2023-12-01",
      endPrecision: "month",
    });
    expect(result.success).toBe(false);
  });
});

describe("UI01 ProjectForm ergonomics, inline context confirmation, and date options", () => {
  it("renders localized Select month/day options without em dashes and without a nested dialog", () => {
    const html = renderToStaticMarkup(
      createElement(ProjectForm, {
        locale: "en",
        ownerId: "00000000-0000-4000-8000-000000000001",
        experiences: [],
        returnTo: "/projects",
      }),
    );
    expect(html).toContain("Select month");
    expect(html).toContain("Select day");
    expect(html).not.toContain("\u2014");
    expect(html).not.toContain("<dialog");
  });

  it("separates 2-column project-form-grid from 1-column project-date-grid and sets edit dialog width to 720px", () => {
    const css = readFileSync("src/app/globals.css", "utf8").replaceAll("\r\n", "\n");
    expect(css).toContain("@media (min-width: 640px) {\n  .project-form-grid {\n    grid-template-columns: repeat(2, minmax(0, 1fr));\n  }\n}");
    expect(css).toContain(".ui-dialog.project-edit-dialog {\n  width: min(100% - 32px, 720px);\n}");
  });
});
