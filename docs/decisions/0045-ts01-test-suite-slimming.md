# Decision 0045: TS01 perampingan dan percepatan arsitektur test suite

Date: 18 Desember 2026

Status: Accepted. Task TS01 DONE lokal pada 18 Desember 2026 (closeout reviewer). Permintaan terarah pengguna untuk merampingkan dan mempercepat test suite tanpa mengurangi jaminan keamanan, data, atau aksesibilitas MVP v0.1. Dieksekusi `gemini-4-hydrogen-xhigh` (Fase 0 sampai 5) di branch `t3/ts01-test-suite-slimming` (base `origin/main` `5228c19`). Gate review `gemini-4-carbon`: **PASS** tanpa P0–P2, tiga catatan sinkronisasi dokumen P3 (`RV1`–`RV3`) ditutup pada closeout Fase 6. [Spec](../superpowers/specs/2026-12-18-test-suite-slimming-design.md), [rencana](../verification/TS01-implementation-plan.md), [gate review](../verification/TS01-gate-review.md), [bukti](../verification/TS01-test-suite-slimming.md). Nol perubahan pada `src/`, `workers/`, `supabase/`, `tests/pdf/`, `tests/perf/`, `tests/live/`, maupun `pnpm-lock.yaml`.

## Context

Seiring bertambahnya fitur `T01`–`T33` dan lima gate `M1`–`M5`, setiap task menambahkan file konfigurasi runner, helper fixture, dan suite verifikasi per-milestone tanpa konsolidasi lintas fase. Pada baseline `5228c19`, repositori memiliki **297 file test & konfigurasi runner** (`50.460` baris non-kosong; melampaui ukuran kode aplikasi `src/` yang berjumlah `39.355` baris non-kosong), termasuk:

- **22 file `playwright*.config.ts`** di root (21 di antaranya meng-hardcode path Windows `node_modules\\.bin\\next.CMD` serta menjalankan `next build` berulang kali pada port `3000–3018`), ditambah 15 spec E2E yang meng-hardcode literal `http://127.0.0.1:30xx`.
- **6 file konfigurasi Vitest** dengan `maxWorkers: 1` pada unit suite dan project browser `@storybook/addon-vitest` tertanam langsung di `vitest.config.ts` utama — yang memicu startup Chromium pada setiap `pnpm test` serta gagal di Windows (`EACCES ::1:63315`) karena port default `63315` jatuh di rentang eksklusi Hyper-V (`63265–63364`).
- **158 file `tests/unit/`**, termasuk 15 file yang membaca kode sumber `.ts`/`.tsx`/`.css`/`.sql`/`.md` menggunakan `readFileSync`/`readdirSync`.
- **35 file `tests/integration/`** dengan duplikasi boilerplate Auth/teardown di 21 file serta iterasi `N` panggilan subproses `docker exec ... psql` berurutan per tabel pada `rowsLeft` dan `sentinelHits` (`account-deletion.test.ts` memakan `295` detik).
- **36 file `tests/e2e/`** dengan subproses CLI worker berulang, tunggu real-clock `35` detik + loop duplikat T30 di `release-a11y.spec.ts` (`786,59` detik), login form berulang ke GoTrue lokal, serta penulisan ulang PNG ke `docs/verification/*-screenshots/` yang mengotori `git status` setiap test dijalankan.
- **49 script `test*`** di `package.json`.

## Decisions

1. **Kontrak tanggung jawab 4-lapisan tanpa duplikasi lintas lapisan.**
   - *pgTAP (`supabase/tests/database/`, 21 file / 1.725 assertion, tidak disentuh):* sumber kebenaran tunggal untuk struktur schema, RLS, grant/privilege, composite FK, trigger, dan kontrak SQL RPC satu transaksi.
   - *Unit (`tests/unit/`, Node multi-core bebas browser):* aturan domain murni, parser/validator Zod, state machine reducer/UI SSR, paritas kamus i18n via impor modul langsung, kontras WCAG token CSS (`theme.test.ts`), dan isolasi thread parser (`parseInThread`).
   - *Integration (`tests/integration/`):* fokus pada interaksi multi-komponen yang tidak dapat dibuktikan pgTAP satu koneksi — balapan konkurensi multi-koneksi (`Promise.all` / `Promise.allSettled`), round-trip Storage privat & signed URL, pipeline worker dengan ClamAV/Gotenberg nyata, redaction log/error sentinel, serta uji lintas katalog rilis (`release-ownership.test.ts`, `release-restore.test.ts`).
   - *E2E (`tests/e2e/`):* alur browser nyata, fokus/keyboard, hidrasi & navigasi Next.js App Router, kontrak jalur manual tanpa AI, matriks aksesibilitas Axe (360/1440 px, light/dark, zoom teks 200%, ARIA snapshot terkunci), dan rendering halaman PDF `pdf.js`.
2. **Dua file konfigurasi Vitest + pemisahan Storybook dan `ops:verify-docs`.**
   - `vitest.config.ts` hanya mendefinisikan 5 project Node (`unit` multi-core paralel, `integration`, `pdf`, `perf`, `live`).
   - Storybook dipisahkan ke `vitest.storybook.config.ts` (`pnpm test:storybook`) dengan `api: { port: 61315, host: "127.0.0.1" }` di luar rentang eksklusi Windows Hyper-V.
   - Pemeriksa sinkronisasi `.env.example`, runbook, dan checklist rilis dipindahkan dari `tests/unit/release-docs.test.ts` ke script mandiri `tests/ops/verify-release-docs.ts` (`pnpm ops:verify-docs`).
3. **Dua file konfigurasi Playwright lintas-platform dengan pola build sekali (`WORKPULSE_E2E_SKIP_BUILD=1`).**
   - 22 file `playwright*.config.ts` dikonsolidasikan menjadi `playwright.config.ts` (port default `3100`, 6 project: `smoke`, `core`, `assisted`, `cv`, `account`, `release`) dan `playwright.google.config.ts` (port default `3101`, `WORKPULSE_AUTH_GOOGLE_ENABLED=true`).
   - Server web memakai perintah lintas-platform `node node_modules/next/dist/bin/next`, membuang seluruh variabel env khusus worker melalui `buildCleanWebEnv`, dan melewati rebuild bila `WORKPULSE_E2E_SKIP_BUILD=1` dan `.next/BUILD_ID` tersedia setelah `pnpm test:e2e:build`.
   - Seluruh literal `127.0.0.1:30xx` di `tests/e2e/` dihapus dan diganti path relatif atau `testInfo.project.use.baseURL`.
4. **Penghapusan anti-pattern `readFileSync` source-grep di `tests/unit/` dan konsolidasi per sub-domain (`158 → 42` file).**
   - `tests/unit/helpers/fake-supabase.ts` menyediakan builder mock Supabase bersama; `tests/unit/i18n.test.ts` mengimpor kamus secara langsung.
   - Pembacaan file dari disk di `tests/unit/` dibatasi hanya pada `theme.test.ts` (`tokens.css` & `globals.css` untuk kalkulasi kontras WCAG AA + guard anti-gradient) dan `ops.test.ts` (`package.json` untuk paritas versi `/api/health` dan pin `playwright`).
5. **Harness E2E bersama, caching `storageState`, in-process worker drain, `page.clock`, dan screenshot opt-in (`36 → 30` file).**
   - `tests/e2e/helpers/fixture.ts` menyediakan `storageStateFor` (maksimal satu login UI per akun untuk menghindari rate-limit GoTrue lokal) dan `writeVerificationShot` yang bersifat no-op kecuali `WORKPULSE_WRITE_SHOTS=1` (atau `T32_WRITE_SCREENSHOTS=1`).
   - `tests/e2e/helpers/workers.ts` menjalankan drain worker secara in-process untuk E2E fitur, sementara `runWorkerCliOnce` dipertahankan pada `m5-pilot-journey.spec.ts` untuk memverifikasi bootstrap CLI `workers/run.ts --once`.
   - `motion-loading.spec.ts` menggunakan `page.clock` menggantikan sleep waktu dinding `35` detik dan menghapus duplikasi loop T30 di `release-a11y.spec.ts`.
6. **Harness Integration terpadu dengan query batch `UNION ALL` dinamis (`35 → 24` file).**
   - `tests/integration/support/harness.ts` menyatukan manajemen akun, layanan, teardown bersih antrean `internal.storage_jobs`, serta mengganti N-loop `psql` pada `rowsLeft` dan `sentinelHits` dengan **satu query `UNION ALL`** yang tetap membaca daftar tabel secara dinamis dari `information_schema.columns`.

## Consequences

- Total file test & config turun dari **297 menjadi 142 file (-52,2%)** (`-4.184` baris total); script `test*` di `package.json` turun dari **49 menjadi 16 (-67,3%)**.
- `pnpm test` kembali hijau di Windows tanpa Chromium dalam **`6,86–7,12` detik Vitest (`8,19–8,37` detik waktu dinding)** untuk `1.257` unit test di `38` file.
- `pnpm test:e2e` (`smoke` dengan `WORKPULSE_E2E_SKIP_BUILD=1`) turun dari **`75,99` detik menjadi `4,80` detik (-93,7%)**; `pnpm test:e2e:release` turun dari **`786,59` detik menjadi `305,73–315,77` detik (-60% s.d. -61%)** tanpa mengotori `git status`.
- `account-deletion.test.ts` turun dari **`295` detik menjadi `53,4` detik (-81,9%)**, dan `pnpm test:integration:release` turun dari **`146,93` detik menjadi `60,52–66,32` detik (-55% s.d. -59%)**.
- Workflow `.github/workflows/ci.yml` tidak lagi menginstal Chromium dua kali di job `checks` dan menjalankan suite integration Supabase-only dalam 2 pemanggilan Vitest (bukan 12 proses terpisah).

## Not promised & Follow-up (P3)

- **N1 (Durasi `pnpm test` vs target `< 5s`):** 35 dari 38 file unit selesai `< 2` detik, tetapi `document-parsers-renderers.test.ts` (`~5` detik) mem-boot 10 `worker_threads` OS nyata yang mengimpor `pdfjs-dist` dari awal serta menguji batas OOM 32 MiB dan timeout 500 ms. Perilaku ini dipertahankan demi menjaga bukti isolasi sandbox parser tanpa Docker.
- **N2 (Flake navigasi transient pra-eksisting):** `tests/e2e/app-frame.spec.ts:220` sempat mengalami 1 kali timeout 5 detik pada `toHaveURL(/\/activity/)` sebelum lulus bersih pada rerun mandiri dan rerun penuh `core`; pembuatan akun `@example.test` via UI signup di `app-frame.spec.ts` dan `auth-profile.spec.ts` tanpa `finally` delete juga merupakan perilaku pra-TS01 yang dapat dirapikan terpisah bila diperlukan.
