# TS01 — Fase 1 Receipt: Konsolidasi Runner Vitest, Playwright, `package.json` & CI

- Tanggal: 2026-12-18
- Branch: `t3/ts01-test-suite-slimming`
- Tujuan: Menyatukan seluruh runner (`vitest` dan `playwright`), memindahkan `release-docs` ke `tests/ops/verify-release-docs.ts`, menghapus path `.CMD`/port `:30xx` hardcoded, serta merampingkan `package.json` dan `.github/workflows/ci.yml` tanpa mengubah cakupan atau isi test.

## 1. Perubahan File

- **Dibuat:**
  - `vitest.storybook.config.ts` (memisahkan `@storybook/addon-vitest` + `@vitest/browser-playwright` dari `pnpm test`; memakai `api: { port: 61315, host: "127.0.0.1" }` untuk menghindari Windows Hyper-V excluded port range `63265–63364` yang mencakup default `63315`)
  - `playwright.google.config.ts` (config tipis port `3101` dengan `WORKPULSE_AUTH_GOOGLE_ENABLED: "true"`)
  - `tests/ops/verify-release-docs.ts` (script Node mandiri pengganti `tests/unit/release-docs.test.ts`)
- **Diubah:**
  - `vitest.config.ts` (5 project Node: `unit` multi-core paralel, `integration`, `pdf`, `perf`, `live`)
  - `playwright.config.ts` (6 project: `smoke`, `core`, `assisted`, `cv`, `account`, `release`; perintah lintas-platform `node node_modules/next/dist/bin/next`; `WORKPULSE_E2E_SKIP_BUILD=1`; helper `buildCleanWebEnv`)
  - 15 spec E2E (`account-deletion`, `ai-consent`, `ai-review`, `app-frame`, `auth-google`, `auth-profile`, `cv-builder`, `cv-export`, `cv-freshness`, `dashboard-timeline`, `import-onboarding`, `import-review`, `m2-manual-journey`, `m4-cv-journey`, `m5-pilot-journey`): mengganti literal `127.0.0.1:30xx` dengan `testInfo.project.use.baseURL` / path relatif (termasuk normalisasi origin link Mailpit pada `app-frame` & `auth-profile` ke `baseURL` karena GoTrue `site_url` lokal tetap `:3000`)
  - `package.json` (hanya `scripts`: 49 script `test*` dirampingkan menjadi 16 script `test*` + `ops:verify-docs`)
  - `.github/workflows/ci.yml` (hapus filter `release_docs`, hapus instalasi Chromium ganda di `checks`, tambah `pnpm ops:verify-docs`, satukan 12 langkah integration Supabase-only di `database` menjadi `account-deletion`/`retention` lalu `pnpm test:integration:ci`, dan pakai `$PW_CLI test --project=smoke`)
- **Dihapus:**
  - 21 file `playwright.<fitur>.config.ts` (`account-deletion`, `achievements`, `activity`, `ai-review`, `ai`, `auth-google`, `auth`, `cv-export`, `cv-freshness`, `cv`, `dashboard`, `evidence`, `import-review`, `import`, `m2`, `m3`, `m4`, `m5`, `projects`, `release`, `ui`)
  - 4 file `vitest.{integration,live,pdf,perf}.config.ts`
  - `tests/unit/release-docs.test.ts` (dipindahkan ke `tests/ops/verify-release-docs.ts`)

## 2. Selisih Struktural vs Baseline Fase 0

| Metrik | Fase 0 (Baseline) | Fase 1 | Selisih |
| --- | ---: | ---: | --- |
| Config `playwright*.config.ts` | 22 | 2 | -20 |
| Config `vitest*` (+ shim) | 6 | 3 (2 config + 1 shim) | -3 |
| Kemunculan `next\.CMD` / `node_modules\\` di config | 21 file | 0 | -21 file |
| Kemunculan `127\.0\.0\.1:30[0-9]{2}` di `tests/e2e/` | 15 file | 0 | -15 file |
| Script `test*` di `package.json` | 49 | 16 (+ `ops:verify-docs`) | -33 script `test*` |

## 3. Hasil Verifikasi Aktual

| Perintah | Exit | Hasil | Durasi (s) | Perbandingan Baseline |
| --- | ---: | --- | ---: | --- |
| `pnpm lint` | 0 | Clean | 19,64 | 35,40s (-44%) |
| `pnpm typecheck` | 0 | Clean | 5,68 | 21,08s (warm TS incremental) |
| `pnpm worker:check` | 0 | Ready (9 jobs) | 0,77 | 1,07s |
| `pnpm ops:verify-docs` | 0 | Ok (37 env vars, 8 metrics, 14 blockers) | 0,66 | Baru |
| `pnpm test` (`--project unit`) | 0 | 154 file / 1.535 passed | 18,36 (Vitest 16,99s) | Baseline gagal startup `EACCES ::1:63315` |
| `pnpm test:storybook` | 0 | 9 file / 42 passed | 17,82 (Vitest 12,87s) | Terisolasi bersih |
| `pnpm test:e2e:build` | 0 | Build produksi tunggal | 30,34 | — |
| `pnpm test:e2e` (`smoke`, `SKIP_BUILD=1`) | 0 | 2/2 passed (tanpa `next build` ulang) | 3,94 | Baseline 75,99s (-95%) |
| `playwright --project=core app-frame.spec.ts` (`SKIP_BUILD=1`) | 0 | 1/1 passed (tanpa `next build` ulang) | 25,49 | — |
| `pnpm test:e2e:auth-google` (`SKIP_BUILD=1`) | 0 | 17/17 passed (tanpa `next build` ulang) | 48,84 | Baseline 65,01s (-25%) |
| `pnpm test:integration:release` | 0 | 2 file / 12/12 passed | 76,34 (Vitest 75,15s) | Baseline 146,93s |
| `pnpm test:pdf` | 0 | 1 file / 46/46 passed | 32,01 | — |
| `pnpm ops:check` | 0 | Semua 8 metrik `0` | — | Clean |

- `git diff origin/main -- src/ workers/ supabase/ tests/pdf/ tests/perf/ tests/live/`: kosong (`0` baris).
- `git status --short` bebas perubahan screenshot di `docs/verification/`.

## 4. Langkah Berikutnya

Lanjut ke **Fase 2**: pembuatan `tests/unit/helpers/fake-supabase.ts` dan `tests/unit/i18n.test.ts`, pembersihan anti-pattern `readFileSync` sesuai tabel §3.1, serta penggabungan `tests/unit/` dari 157 file menjadi ≤ 45 file dengan target waktu `pnpm test < 5 detik`.
