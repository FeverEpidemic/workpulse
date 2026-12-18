# TS01 — Fase 4 Receipt: Harness Integration Bersama, Batch SQL & Konsolidasi Suite (`35 → 24 File`)

- Tanggal: 2026-12-18
- Branch: `t3/ts01-test-suite-slimming`

## 1. Perubahan Utama

1. **Harness Terpadu (`tests/integration/support/harness.ts`):**
   - Menggantikan `account-deletion-support.ts`, `cv-export-support.ts`, dan `ai-usage-support.ts`, serta boilerplate `createUser`/`signIn`/`afterAll` di `21` suite integration.
   - `rowsLeft(userId)` dan `sentinelHits(sentinel)` sekarang memakai **satu query dinamis `UNION ALL` SQL (`sql`)** per pemanggilan (bukan iterasi `N` panggilan `execFileSync("docker", ["exec", ..., "psql"])` per tabel).
   - `teardownHarness()` menangani `signOut`, pembersihan objek Storage (`export/`, `import/`, `evidence/`), penghapusan akun (dengan fallback `begin_account_deletion` + `runUntilCompleted`), pembersihan receipt `internal.account_deletions`, dan drain sisa `internal.storage_jobs` yang dipicu `CASCADE DELETE` agar suite berikutnya tidak mewarisi backlog antrean.
   - Menambahkan `vi.mock("server-only", () => ({}))` langsung di `harness.ts` agar semua suite domain dapat mengimpor repository/service server secara aman tanpa duplikasi mock per file.
2. **Konsolidasi Suite (`35 → 24` file, `22` file test + `2` file helper):**
   - `evidence-backend.test.ts` + `evidence-lifecycle.test.ts` + `evidence-pipeline.test.ts` + `evidence-scanner-real.test.ts` → `evidence.test.ts` (non-destructive tests me-reuse akun `beforeAll`).
   - `cv-export.test.ts` + `cv-export-preview.test.ts` + `cv-export-renderer-real.test.ts` → `cv-export.test.ts`.
   - `import-staging.test.ts` + `import-renderer-real.test.ts` → `import-staging.test.ts`.
   - `import-commit.test.ts` + `import-review-ui.test.ts` → `import-commit.test.ts`.
   - `ai-jobs.test.ts` + `ai-usage-limits.test.ts` → `ai-jobs.test.ts`.
   - `m3-assisted-entry.test.ts` + `m4-cv-output.test.ts` → `cross-domain.test.ts` (mempertahankan `m2-cross-domain.test.ts` tetap terpisah dan Supabase-only untuk `test:integration:ci`).
   - Seluruh skenario `Promise.all` / `Promise.allSettled` race & concurrency, log hygiene / redaction sentinel, real ClamAV/Gotenberg checks, serta logika `release-ownership.test.ts` dan `release-restore.test.ts` dipertahankan utuh (`247` panggilan statis `it`/`test` tetap `247`).
3. **CI & Kontrak `test:integration:ci`:**
   - Daftar 12 file di `test:integration:ci` pada `package.json` dan `.github/workflows/ci.yml` tetap valid dan murni Supabase-only (`account-deletion.test.ts` & `retention.test.ts` + `test:integration:ci` tanpa ketergantungan ClamAV/Gotenberg).

## 2. Perbandingan Kuantitatif Integration Layer

| Metrik | Baseline Fase 0 | Setelah Fase 4 | Perubahan |
| --- | ---: | ---: | ---: |
| Total file `tests/integration/**` | 35 | 24 (22 test + 2 support) | **-31,4%** (`<= 25`) |
| Baris non-kosong | 11.475 | 10.418 | **-9,2%** (`-1.057`) |
| Baris total (`wc -l`) | 12.784 | 11.603 | **-9,2%** (`-1.181`) |
| File dengan implementasi `createUser` lokal | 21 | 1 (`support/harness.ts`) | Dikonsolidasi |
| Panggilan statis `it`/`test` | 247 | 247 | Utuh (0 test dihapus) |
| Durasi `account-deletion` + `retention` | 333,29s | ~62,04s (`51,98s + 10,06s`) | **-81,4%** |
| Durasi `test:integration:release` | 146,93s | 60,52s | **-58,8%** |
| Durasi `test:integration:ci` (12 file) | — | 237,97s | Lulus clean |
| Durasi penuh `pnpm test:integration` (22 file) | — | 732,04s | Lulus clean |

## 3. Verifikasi Fase 4

- `pnpm typecheck`: exit `0`
- `pnpm lint`: exit `0`
- `pnpm db:test`: exit `0` (`21/21` file `pg_prove`, `52s`)
- `pnpm test:pdf`: exit `0` (`1` file, `46/46` passed, `31.46s`)
- `pnpm test:integration`: exit `0` (seluruh 22 file termasuk ClamAV & Gotenberg, `732.04s`, `BEFORE_USERS=47`, `AFTER_USERS=47` -> `0` kebocoran akun)
- `pnpm test:integration:ci`: exit `0` (`237.97s`)
- `pnpm test:integration:release`: exit `0` (`60.52s`)
- `pnpm ops:check`: exit `0` (`status: "ok"`, semua 8 metrik bernilai `0`)
- `git diff origin/main -- src/ workers/ supabase/ tests/pdf/ tests/perf/ tests/live/`: `0` baris berubah (`PROD_DIFF_LINES=0`).
