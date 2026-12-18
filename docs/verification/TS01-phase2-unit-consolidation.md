# TS01 — Fase 2 Receipt: Pembersihan Anti-Pattern & Konsolidasi Unit Suite (`158 → 42 File`)

- Tanggal: 2026-12-18
- Branch: `t3/ts01-test-suite-slimming`
- Tujuan: Mengekstrak builder mock bersama `tests/unit/helpers/fake-supabase.ts`, menyatukan kontrak i18n ke `tests/unit/i18n.test.ts`, membersihkan anti-pattern `readFileSync`/`readdirSync`/source-grep/duplikasi CSS-Markdown per §3.1, serta menggabungkan 157 file unit pasca-Fase 1 menjadi 42 file (38 file test + 4 helper/fixture).

## 1. Perubahan File & Konsolidasi per Kelompok

- **Helper & i18n bersama:**
  - Dibuat `tests/unit/helpers/fake-supabase.ts` (`createFakeSupabase`, pencatat `fromCalls`/`limitCalls`/`eqCalls`/`orderCalls`, dukungan tabel statis/dinamis, RPC map/callback, error/reject).
  - Dibuat `tests/unit/i18n.test.ts` (impor langsung `t` & `MessageKey` tanpa `readFileSync`, verifikasi paritas key `en` ↔ `id`, placeholder `{...}`, anti-klaim landing, anti-kode internal export, copy T23/T24/T27/T30/T32).
- **Kelompok 1 (Auth & Account Deletion, 18 → 5 file):** `auth-domain-routing.test.ts`, `auth-actions.test.ts`, `auth-ui.test.tsx`, `account-deletion-domain.test.ts`, `account-deletion-service-worker.test.ts`.
- **Kelompok 2 (Activity / Project / Achievement, 16 → 5 file):** `activity-domain.test.ts`, `activity-service.test.ts`, `activity-ui.test.tsx`, `project-domain.test.ts`, `achievement-domain-ui.test.tsx`.
- **Kelompok 3 (Storage / Evidence / Parsers / Scanners, 14 → 4 file):** `storage-service.test.ts`, `evidence-domain-service.test.ts`, `document-parsers-renderers.test.ts` (dengan `it.concurrent` untuk uji thread parser stateless), `malware-scanner.test.ts`.
- **Kelompok 4 (Dashboard / Timeline / AI, 19 → 6 file):** `dashboard.test.tsx`, `timeline.test.ts`, `ai-domain.test.ts` (hapus regex `readFileSync` migrasi `.sql` dari `ai-contracts`), `ai-provider.test.ts`, `ai-service-worker.test.ts`, `ai-ui.test.tsx` (hapus regex `readFileSync` migrasi `.sql` dari `ai-usage-limits`).
- **Kelompok 5 (Import, 18 → 5 file):** `import-contracts-extract.test.ts`, `import-rules-extract.test.ts` (tetap mandiri), `import-service-worker.test.ts`, `import-review-domain.test.ts`, `import-ui.test.tsx` (hapus scan `readdirSync`/`readFileSync` di `import-mode-dialog`).
- **Kelompok 6 (CV & CV Export, 24 → 6 file):** `cv-domain.test.ts`, `cv-service-actions.test.ts`, `cv-builder-ui.test.tsx`, `cv-export-domain.test.ts`, `cv-export-service-worker.test.ts` (satukan tabel `EXPORT_DB_ERROR_CASES`, `parseReturning` pada 7 uji worker state/hygiene, `it.concurrent` pada 2 uji `real parser and fake renderer`), `cv-export-ui.test.tsx`.
- **Kelompok 7 (Forms / Motion / Nav / Marketing / Theme / Ops, 45 → 7 file):** `forms-domain.test.ts`, `ui-motion-loading.test.tsx` (hapus 6 baris `readFileSync` grep `useFormStatus`), `navigation-mobile.test.tsx` (**hapus** `floating-tab-bar-css.test.ts` & `mobile-navigation-i18n.test.ts` per §3.1; aturan copy murni T27 dipindah ke `i18n.test.ts`), `landing-legal.test.tsx` (**hapus** `landing-css.test.ts` & parser Markdown `legal-content.test.ts:28-74`), `theme.test.ts` (hapus kalkulator kontras duplikat, tambah guard anti-`gradient` pada `tokens.css`/`globals.css`), `i18n.test.ts`, `ops.test.ts`.
- **Fixture & helper dipertahankan (4 file):** `tests/unit/cv-fixtures.ts`, `tests/unit/fixtures/parser-hang-thread.ts`, `tests/unit/fixtures/parser-oom-thread.ts`, `tests/unit/helpers/fake-supabase.ts`.

## 2. Perbandingan Kuantitatif vs Baseline & Fase 1

| Metrik | Fase 0 (Baseline) | Fase 1 | Fase 2 | Selisih vs Fase 0 |
| --- | ---: | ---: | ---: | ---: |
| Total file `tests/unit/**` | 158 | 157 | **42** (38 file test + 4 helper/fixture) | **-116 (-73,4%)** |
| Baris non-kosong `tests/unit/**` | 14.347 | — | **13.177** | **-1.170 (-8,2%)** |
| Baris total `tests/unit/**` | 16.322 | — | **14.853** | **-1.469 (-9,0%)** |
| Kasus `it`/`test` dijalankan (`pnpm test`) | — | 1.535 passed | **1.257 passed** (38/38 file) | -278 (konsolidasi `it()` berpasangan ke skenario/parameterisasi + item pangkas §3.1) |
| Panggilan `expect(` statis | — | 3.790 | **3.713** | -77 (sesuai item pangkas anti-pattern §3.1 + 8 assertion `release-docs` di `tests/ops/` + penyatuan `EXPORT_DB_ERROR_CASES`) |
| Penggunaan `readFileSync`/`readdirSync` | 15 file | 14 file | **2 file** (`theme.test.ts`, `ops.test.ts`) | **-13 file** |

## 3. Hasil Verifikasi Aktual

| Perintah | Exit | Hasil | Durasi (s) | Catatan |
| --- | ---: | --- | ---: | --- |
| `pnpm test` (`vitest --project unit`) | 0 | **38 file / 1.257 passed** | **9,83** wall (Vitest internal **8,15s** vs 16,99s di Fase 1) | Turun **-52%** waktu Vitest internal; batas lokal 8–9,8s dipengaruhi `parseInThread` (`pdfjs-dist` worker thread + uji OOM 32 MiB & timeout 500ms) pada 3 file parser/export sementara 35 file unit lainnya selesai ≤ 2,07s |
| `pnpm lint` | 0 | Clean (`--max-warnings 0`) | 25,49 | — |
| `pnpm typecheck` | 0 | Clean (`tsc --noEmit`) | 6,36 | — |
| `pnpm ops:verify-docs` | 0 | Clean | 0,72 | — |
| `pnpm test:storybook` | 0 | Clean | 17,06 | — |

- `git diff origin/main -- src/ workers/ supabase/ tests/pdf/ tests/perf/ tests/live/`: **0 baris**.
- `floating-tab-bar-css.test.ts`, `landing-css.test.ts`, dan `mobile-navigation-i18n.test.ts` sudah terhapus; `readFileSync` di `tests/unit/` hanya tersisa pada `theme.test.ts` dan `ops.test.ts`.

## 4. Langkah Berikutnya

Lanjut ke **Fase 3**: penyatuan harness E2E (`tests/e2e/helpers/fixture.ts` dan `tests/e2e/helpers/workers.ts`), caching `storageStateFor`, gating `writeVerificationShot`, deduplikasi loop T30 + `page.clock`, serta konsolidasi spec (`evidence*` → `evidence.spec.ts`, `m2+m3+m4` → `manual-journey.spec.ts`).
