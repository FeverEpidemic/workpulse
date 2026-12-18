import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";

import { DEFAULT_THRESHOLDS, METRIC_NAMES } from "../../workers/ops-check.ts";

// T25 plan sections 1.16 and 3.4: the release runbook lists exactly the variables of .env.example, with the alert
// thresholds the check really uses, and the checklist keeps the production blockers open until they are proven.

const root = new URL("../../", import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root), "utf8");

const RUNBOOK = "docs/verification/T25-release-runbook.md";
const CHECKLIST = "docs/verification/T25-release-checklist.md";

function envNames(): string[] {
  const names = new Set<string>();
  for (const line of read(".env.example").split(/\r?\n/)) {
    const match = line.match(/^\s*#?\s*([A-Z][A-Z0-9_]*)=/);
    if (match) names.add(match[1]!);
  }
  return [...names].sort();
}

/** Rows of the environment table in the runbook: `| \`NAME\` | process | kind | default | … |`. */
function runbookRows(): { name: string; cells: string[] }[] {
  const section = read(RUNBOOK).split(/^## /m).find((part) => part.startsWith("2. Variabel lingkungan"));
  if (!section) throw new Error("the runbook has no section '2. Variabel lingkungan'");
  const rows: { name: string; cells: string[] }[] = [];
  for (const line of section.split(/\r?\n/)) {
    const match = line.match(/^\|\s*`([A-Z][A-Z0-9_]*)`\s*\|(.*)\|\s*$/);
    if (match) rows.push({ name: match[1]!, cells: match[2]!.split("|").map((cell) => cell.trim()) });
  }
  return rows;
}

function main(): void {
  assert.equal(existsSync(new URL(RUNBOOK, root)), true, `${RUNBOOK} must exist`);
  assert.equal(existsSync(new URL(CHECKLIST, root)), true, `${CHECKLIST} must exist`);

  const rows = runbookRows();
  const names = rows.map((row) => row.name);
  assert.equal(new Set(names).size, names.length, "a variable is listed twice in the runbook");
  assert.deepEqual(names.slice().sort(), envNames(), "runbook env table must match .env.example");

  for (const row of rows) {
    assert.ok(row.cells.length >= 4, `${row.name}: expected at least 4 columns`);
    assert.match(row.cells[0] ?? "", /^(web|worker|web dan worker|ops|tes)/, `${row.name}: process`);
    assert.match(row.cells[1] ?? "", /^(publik|rahasia|konfigurasi)/, `${row.name}: kind`);
    assert.notEqual(row.cells[2] ?? "", "", `${row.name}: default`);
  }

  const variableOf: Record<string, string> = {
    account_deletion_overdue: "WORKPULSE_ALERT_DELETION_OVERDUE",
    storage_cleanup_failed: "WORKPULSE_ALERT_CLEANUP_FAILED",
    storage_cleanup_overdue: "WORKPULSE_ALERT_CLEANUP_OVERDUE",
    import_purge_overdue: "WORKPULSE_ALERT_IMPORT_PURGE_OVERDUE",
    export_purge_overdue: "WORKPULSE_ALERT_EXPORT_PURGE_OVERDUE",
    evidence_stuck: "WORKPULSE_ALERT_EVIDENCE_STUCK",
    jobs_failed_24h: "WORKPULSE_ALERT_JOBS_FAILED_24H",
    jobs_expired_lease: "WORKPULSE_ALERT_JOBS_EXPIRED_LEASE",
  };
  for (const metric of METRIC_NAMES) {
    const row = rows.find((entry) => entry.name === variableOf[metric]);
    assert.ok(row, `${metric}: variable row missing in runbook`);
    assert.equal(row.cells[2], String(DEFAULT_THRESHOLDS[metric]), `${metric}: default threshold mismatch`);
  }

  const runbookText = read(RUNBOOK);
  for (const metric of METRIC_NAMES) {
    assert.ok(runbookText.includes(`\`${metric}\``), `runbook must describe metric ${metric}`);
  }

  for (const heading of [
    "## 1. Topologi",
    "## 3. Deploy",
    "## 4. Worker",
    "## 5. Pemeriksaan kesehatan",
    "## 6. Rollback",
    "## 7. Backup dan restore",
    "## 8. Insiden privasi",
  ]) {
    assert.ok(runbookText.includes(heading), `runbook missing heading ${heading}`);
  }
  assert.match(runbookText, /migrate.*worker.*web/is, "runbook must state deploy order");
  assert.match(runbookText, /forward fix|perbaikan maju/i, "runbook must state forward-fix rollback");
  assert.doesNotMatch(runbookText, /db reset/i, "runbook must not recommend db reset");
  assert.doesNotMatch(runbookText, /sb_secret_[A-Za-z0-9]|eyJ[A-Za-z0-9_-]{10}/, "runbook must not contain secrets");

  const blockerRows = read(CHECKLIST).split(/\r?\n/).filter((line) => /\bBLOCKER\b/.test(line));
  const joinedBlockers = blockerRows.join("\n").toLowerCase();
  for (const topic of ["staging", "retensi backup", "otorisasi deploy", "domain", "smtp", "scanner", "renderer", "ai"]) {
    assert.ok(joinedBlockers.includes(topic), `checklist must retain BLOCKER about ${topic}`);
  }
  for (const row of blockerRows) {
    assert.doesNotMatch(row, /\[x\]/i, `a blocker is never ticked without a receipt: ${row}`);
  }

  process.stdout.write(`verify-release-docs: ok (${names.length} env vars, ${METRIC_NAMES.length} metrics, ${blockerRows.length} blockers)\n`);
}

main();
