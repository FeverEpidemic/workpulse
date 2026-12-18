# TS01 — Perampingan Arsitektur dan Suite Test WorkPulse (desain)

Tanggal: 18 Desember 2026
Status: draft desain, menunggu persetujuan pemilik produk
Jenis task: infrastruktur pengujian (`TS01`, di luar penomoran fitur produk `T01–T34` seperti `CI01`)
Perkiraan nomor decision: `0045` (dicek ulang saat closeout terhadap `docs/decisions/`)

## 1. Tujuan dan Latar Belakang

Seiring penyelesaian `T01–T32` dan Gate `M2–M5`, setiap task dan milestone menambahkan file konfigurasi runner, helper fixture, serta file test baru secara terisolasi. Akibatnya, kode pengujian dan konfigurasi runner kini melampaui ukuran seluruh kode aplikasi, domain, server, dan worker:

| Layer / Lokasi | File Saat Ini | Baris Saat Ini | Masalah Utama |
| --- | ---: | ---: | --- |
| `playwright*.config.ts` (root) | 22 | 690 | 21 config hardcode `node_modules\\.bin\\next.CMD` (gagal di Linux/CI) dan menjalankan `next build` berulang (`reuseExistingServer: false`) pada 20 port berbeda |
| `vitest*.config.ts` + shim (root) | 6 | 129 | `maxWorkers: 1` di unit test murni Node; `pnpm test` menyalakan Playwright Chromium hanya untuk 9 file `.stories.tsx` (224 baris) |
| `tests/unit/**` | 158 | 14.202 | 62 file berukuran ≤ 50 baris; 15 file mem-parsing teks mentah `.css`/`.tsx`/`.md`/`.sql`; 15 file menyalin mock `fakeClient` (~450 baris) |
| `tests/integration/**` | 35 | 11.475 | ~183 pembuatan akun HTTP GoTrue (bcrypt) di dalam `it()`; 125+ proses sinkron `docker exec psql`; duplikasi 4x–5x terhadap pgTAP |
| `tests/e2e/**` | 36 | 11.131 | ~1.800 baris boilerplate `createUser`/`signIn` terduplikasi; 70+ login via form UI; ~4,5 menit `waitForTimeout`/timer waktu nyata; 110+ penulisan PNG ke `docs/verification/` di setiap run |
| `supabase/tests/database/*.test.sql` | 21 | 10.286 | Suite pgTAP transaksional cepat — sumber kebenaran constraint SQL, RLS, dan RPC (**dipertahankan 100%**) |
| `tests/{pdf,perf,live}` + fixtures + stories | 19 | 2.130 | QA PDF Gotenberg nyata, benchmark p95 T24, live smoke AI, fixture dokumen, 9 Storybook stories (**dipertahankan 100%**) |
| **Total Test & Config** | **297** | **50.043** | **49 script `test*` di `package.json` vs 318 file / 39.152 baris di `src/`** |

**Tujuan TS01:** Merampingkan jumlah file, jumlah baris boilerplate, jumlah script `package.json`, dan waktu eksekusi lokal maupun CI sebesar **55% lebih sedikit file** dan **65–80% waktu jalan lebih cepat**, tanpa menyentuh kode produk (`src/`, `workers/`, `supabase/migrations/`) dan **tanpa mengurangi satu pun jaminan keamanan, kepemilikan data, transaksi, atau kualitas PDF**.

### 1.1 Kriteria Sukses

1. **Konfigurasi runner ramping dan lintas-platform:** 28 file config (`22` Playwright + `6` Vitest/shim) menyusut menjadi **maksimal 4 file** (`playwright.config.ts`, `playwright.google.config.ts` tipis, `vitest.config.ts`, `vitest.storybook.config.ts`), tanpa path `.CMD` atau backslash Windows, sehingga semua suite E2E dapat dijalankan di Windows maupun Linux/CI.
2. **Satu kali build untuk E2E:** Menjalankan beberapa project E2E hanya membutuhkan **satu** `next build`, bukan kompilasi ulang per suite.
3. **Unit suite cepat & bebas browser:** `pnpm test` hanya menjalankan unit test Node secara paralel multi-core (tanpa menyalakan headless Chromium Storybook), selesai dalam **< 5 detik** secara lokal, dan jumlah file `tests/unit/` turun dari **158 menjadi ≤ 45 file** tanpa kehilangan pengujian aturan domain.
4. **Bebas test fragil berbasis teks CSS/Markdown:** Refaktor komentar CSS, pemecahan stylesheet, atau pencentangan dokumen checklist di `docs/` tidak lagi mematahkan `pnpm test`.
5. **Working tree tetap bersih seusai test:** Menjalankan suite E2E apa pun secara default tidak menulis atau menimpa file PNG/WebM di `docs/verification/*-screenshots/` kecuali `WORKPULSE_WRITE_SHOTS=1` disetel eksplisit.
6. **Tidak ada sleep timer dinding di matriks release:** Pengujian `SlowLoadingNotice` (8 detik), `ProgressStatus` lambat (30 detik), dan `Toast` (4,5 detik) memakai `page.clock` dan tidak dijalankan berulang di dua spec berbeda dalam run yang sama.
7. **Database & antrean bersih seusai suite:** Setelah seluruh suite integration dan E2E dijalankan pada stack lokal, `pnpm ops:check` keluar dengan kode `0` (semua metrik kesehatan operasional bernilai `0`).
8. **Zero invariant loss:** Seluruh 21 file pgTAP (`pnpm db:test`), penjaga isolasi katalog (`release-ownership.test.ts`), pemulihan penghapusan (`release-restore.test.ts`), QA PDF nyata (`pnpm test:pdf`), dan benchmark performa (`pnpm test:perf`) tetap utuh dan lulus.

### 1.2 Di Luar Cakupan

- Mengubah kode produk di `src/**`, `workers/**`, atau `supabase/migrations/**` (termasuk perbaikan temuan audit UI yang akan dikerjakan pada task terpisah setelah `TS01`).
- Mengubah atau menghapus assertion di `supabase/tests/database/*.test.sql`, `tests/pdf/**`, `tests/perf/**`, atau `tests/live/**`.
- Menambah dependency npm baru atau mengubah versi package di `package.json`.
- Menambah `retries`, `continue-on-error`, atau `test.skip` untuk menyembunyikan test flaky.

---

## 2. Kontrak Kepemilikan Invariant (Zero Coverage Regression)

Masalah terbesar suite saat ini adalah satu invariant diuji **4 sampai 5 kali** di semua lapisan. `TS01` menetapkan batas tanggung jawab tegas per lapisan agar pemangkasan tidak pernah meninggalkan celah keamanan:

| Lapisan | Pemilik Otoritatif Atas Invariant Berikut | Yang TIDAK Perlu Diulang di Lapisan Ini |
| --- | --- | --- |
| **1. pgTAP (`supabase/tests/database/*.test.sql`) + Katalog Release (`tests/integration/release-ownership.test.ts`)** | RLS `select/insert/update/delete`, pencabutan privilege `anon`, `security definer` + `search_path`, composite ownership FK `(user_id, parent_id)`, trigger `zz_guard_account_writable` (`42501 ACCOUNT_DELETING`), SQL check constraints, validasi `expected_revision` & hash idempotensi di RPC, transaksi atomik SQL, trigger allowlist `internal.product_events`, serta isolasi 2-akun atas seluruh tabel & 47 parameter RPC ber-ID dari katalog PostgreSQL. | **(Tidak dipangkas sama sekali — 100% dipertahankan.)** |
| **2. Unit (`tests/unit/*.test.{ts,tsx}`)** | Logika murni domain (`src/domain/**`), skema Zod, normalisasi tanggal parsial/timezone/kursor/filter, parser CV berbasis aturan (`rules-extract`), state machine freshness & outline/preview/print-HTML CV, minimisasi/validasi output AI, pemetaan error DB → kode error service/action, SSR markup komponen kritis, batas sandboxing `worker_threads` (OOM/timeout), protokol adapter (ClamAV/OpenAI/Gotenberg), paritas kamus `en`/`id`, dan rasio kontras WCAG AA 37 pasangan token (`theme-contrast`). | Grep teks mentah `.css`, `.tsx`, `.sql`, atau `.md` yang menduplikasi kompiler TypeScript, pgTAP, atau browser E2E. |
| **3. Integration (`tests/integration/*.test.ts`)** | Kontrak TypeScript service ↔ Supabase nyata, redaksi pesan error & `correlationId` (ketiadaan kebocoran sentinel privat ke respons/log), *race condition* multi-koneksi paralel (`Promise.allSettled`), orkestrasi pass worker nyata (`ai`, `evidence`, `import`, `export`, `account-deletion`), serta integrasi adapter nyata (Storage privat, ClamAV `workpulse-t10-clamav`, Gotenberg `workpulse-t15-gotenberg` & `workpulse-t21-pdf`). | Pengujian ulang batas panjang kolom SQL tunggal atau skenario RLS dasar 2-akun per tabel yang sudah dibuktikan pgTAP dan `release-ownership.test.ts`. |
| **4. Browser E2E (`tests/e2e/*.spec.ts`) & PDF/Perf (`tests/pdf`, `tests/perf`)** | Alur nyata pengguna di browser terhadap build produksi (jalur manual penuh tanpa AI, auth email/Mailpit & Google PKCE, assisted AI review, CV import S02→S03, CV builder S13→preview/export PDF nyata S14, penghapusan akun S12), navigasi keyboard/fokus dialog, serta matriks terpusat WCAG 2.2 AA & layout `360px/1440px × light/dark × en/id` (`release-a11y.spec.ts`). | Menjalankan scan penuh Axe di setiap langkah sub-test fitur yang layarnya sudah diaudit matriks `release-a11y`, login form `/sign-in` berulang untuk setup non-auth, dan penulisan ratusan screenshot PNG di setiap run regresi. |

---

## 3. Desain Arsitektur Baru per Lapisan

### 3.1 Konsolidasi Runner, Konfigurasi & CI (`28 file → 4 file`)

#### A. Playwright (`22 file → 2 file`: `playwright.config.ts` + `playwright.google.config.ts`)
1. **Perintah server lintas-platform & satu kali build:**
   - Seluruh 21 config lama menjalankan `node_modules\\.bin\\next.CMD build && node_modules\\.bin\\next.CMD start --port <3000..3018>`.
   - Di arsitektur baru, script `pretest:e2e` (atau `pnpm test:e2e:build` saat `.next/BUILD_ID` belum disiapkan atau saat `WORKPULSE_E2E_BUILD=1`) melakukan build sekali lewat `node node_modules/next/dist/bin/next build`, sedangkan `webServer.command` di `playwright.config.ts` hanya menjalankan `node node_modules/next/dist/bin/next start --port ${PORT}` (atau langsung `build && start` hanya bila `WORKPULSE_E2E_NOBUILD !== "1"`). Dengan `reuseExistingServer: !process.env.CI`, eksekusi multi-project lokal memakai satu proses server yang sama pada `PORT = Number(process.env.WORKPULSE_E2E_PORT ?? 3100)`.
2. **Sanitasi environment web server yang seragam:**
   - Proses Next.js web tidak pernah membutuhkan variabel khusus worker (`WORKPULSE_AI_*`, `WORKPULSE_OPENAI_*`, `WORKPULSE_DOCX_*`, `WORKPULSE_GOTENBERG_*`, `WORKPULSE_PDF_*`). Filter `webEnv` diterapkan secara universal di `playwright.config.ts`, sehingga cocok untuk seluruh 27 spec non-Google sekaligus (termasuk penjaga non-AI di `m2-manual-journey.spec.ts`).
3. **Pembagian Playwright `projects` di `playwright.config.ts`:**
   - `smoke`: `smoke.spec.ts` (tanpa Supabase penuh, cepat untuk smoke image/CI).
   - `core`: `auth-profile.spec.ts`, `app-frame.spec.ts`, `activity-ui.spec.ts`, `projects-ui.spec.ts`, `achievements-ui.spec.ts`, `dashboard-timeline.spec.ts`, `evidence-api.spec.ts`, `evidence-ui.spec.ts` (menghapus duplikasi 3 spec UI yang sebelumnya ikut dijalankan ulang oleh `playwright.evidence.config.ts`).
   - `assisted`: `ai-consent.spec.ts`, `ai-review.spec.ts`, `import-onboarding.spec.ts`, `import-review.spec.ts`.
   - `cv`: `cv-builder.spec.ts`, `cv-freshness.spec.ts`, `cv-export.spec.ts`.
   - `account`: `account-deletion.spec.ts`, `m5-pilot-journey.spec.ts`.
   - `release`: `release-a11y.spec.ts`, `release-keyboard.spec.ts`, `mobile-tab-bar.spec.ts`, `motion-loading.spec.ts`, `landing.spec.ts`, `landing-motion.spec.ts`.
4. **Satu config tipis `playwright.google.config.ts` (~20 baris):**
   - Mengimpor konfigurasi dasar dari `playwright.config.ts` dan hanya menyalakan `WORKPULSE_AUTH_GOOGLE_ENABLED: "true"` pada port terpisah (`3101`) untuk `auth-google.spec.ts`, sehingga server default tidak pernah tercemar flag Google dan run biasa tidak menyalakan dua server.
5. **Penghapusan origin/port hardcoded di spec:**
   - Seluruh konstanta `const BASE_URL = "http://127.0.0.1:30xx"` / `ORIGIN` di 14 file `.spec.ts` diganti membaca `testInfo.project.use.baseURL` atau path relatif.

#### B. Vitest (`6 file → 2 file`: `vitest.config.ts` + `vitest.storybook.config.ts`)
1. **`vitest.config.ts` terpadu berbasis Vitest `projects`:**
   - `unit`: `tests/unit/**/*.test.{ts,tsx}`, `environment: "node"`, **tanpa `maxWorkers: 1`** (paralel penuh di semua core CPU).
   - `integration`: `tests/integration/**/*.test.ts`, `maxWorkers: 1`, `testTimeout: 45_000`, `hookTimeout: 45_000`.
   - `pdf`: `tests/pdf/**/*.test.ts`, `maxWorkers: 1`, `testTimeout: 120_000`.
   - `perf`: `tests/perf/**/*.test.ts`, `maxWorkers: 1`, `testTimeout: 300_000`.
   - `live`: `tests/live/**/*.test.ts`, `maxWorkers: 1`, `testTimeout: 120_000`.
   - `pnpm test` menjalankan `vitest run --configLoader native --project unit` secara default.
2. **`vitest.storybook.config.ts` terpisah (`pnpm test:storybook`):**
   - Memindahkan plugin `@storybook/addon-vitest` + `@vitest/browser-playwright` keluar dari `pnpm test` harian ke `pnpm test:storybook`.

#### C. GitHub Actions CI (`.github/workflows/ci.yml`)
1. Pada job `checks`: hapus langkah instalasi Playwright Chromium ganda karena `pnpm test` kini murni unit Node (Chromium tetap terpasang di job `database` untuk smoke E2E, atau ditambahkan langkah `pnpm build-storybook` ringan bila diperlukan tanpa browser ganda). Hapus filter khusus `release_docs` setelah `release-docs.test.ts` dipindah dari unit test.
2. Pada job `database`: ganti 12 baris eksekusi serial `pnpm test:integration:*` menjadi **2 pemanggilan proses Vitest** (`account-deletion` & `retention` terlebih dahulu agar antrean cleanup bersih, diikuti 11 file integration Supabase-only sekaligus dalam satu `vitest run --project integration`), memangkas 10 cold boot Node + Vite.

---

### 3.2 Pembersihan Anti-Pattern & Konsolidasi Unit Suite (`158 file → ~42 file`)

#### A. Kebijakan atas 15 Test `readFileSync` (Teks Mentah CSS / Markdown / SQL / Source)

| File Saat Ini | Keputusan | Alasan & Pengganti Invariant |
| --- | --- | --- |
| `floating-tab-bar-css.test.ts` (101) | **Hapus** | Mem-parsing kurung kurawal `globals.css`; perilaku kapsul mengambang 360/768 px, compact state, dan border dark mode sudah diuji secara komputasi nyata di `tests/e2e/mobile-tab-bar.spec.ts`. |
| `landing-css.test.ts` (85) | **Hapus** | Memotong `globals.css` pada komentar literal `/* T32 landing */`; animasi reveal dua arah, tab slide, hover, print, dan reduced-motion sudah diuji di `tests/e2e/landing-motion.spec.ts`. Cek larangan `gradient` dipindah 5 baris ke `theme.test.ts`. |
| `release-docs.test.ts` (97) | **Pindah ke `tests/ops/verify-release-docs.ts` (`pnpm ops:verify-docs`)** | Bukan unit test kode; memaksa CI penuh jalan saat edit Markdown dan mematahkan `pnpm test` begitu satu checkbox `[x]` dicentang di checklist rilis. Menaruhnya di `tests/ops/` juga menjaga `workers/` dan image Docker worker tetap murni kode produksi. |
| `mobile-navigation-i18n.test.ts` (71) | **Hapus** | Menelusuri pohon `src/` via `readdirSync` untuk mencari key yang sudah dihapus (sudah dijaga tipe `MessageKey` pada `tsc --noEmit`). |
| `theme-preference.test.ts` (89) | **Pangkas & Gabung ke `theme.test.ts`** | 50 baris kalkulator kontras di dalamnya duplikat 100% dengan `theme-contrast.test.ts` (137 baris). Pertahankan 25 baris uji `parseThemePreference`/`resolveTheme` bersama `theme-contrast.test.ts` dan `motion-tokens.test.ts` (batas ≤ 240 ms). |
| `legal-content.test.ts` (107) | **Pangkas 55 baris diff Markdown** | Pertahankan pengujian runtime `canPublishLegal`, `LEGAL_DRAFT`, dan deteksi placeholder kosong; hapus parser Markdown manual terhadap `docs/legal/*-draft.md`. |
| `import-mode-dialog.test.tsx` (183) & `button-pending.test.tsx` (34) | **Pangkas blok `readFileSync` akhir** | Pertahankan 100% pengujian render SSR komponen; hapus blok `readdirSync`/`readFileSync` yang meng-grep teks `.tsx`. |
| `ai-contracts.test.ts` (56) & `ai-usage-limits.test.tsx` (113) | **Pangkas regex file `.sql` migrasi** | Constraint tabel & RPC sudah diuji langsung terhadap katalog PostgreSQL aktif oleh pgTAP; pertahankan 100% uji batas konstanta TS, `parseAiUsageRows`, dan render UI limit. |
| `landing-copy.test.ts` (59), `motion-copy.test.tsx` (20), `cv-export-i18n.test.ts` (119), `account-deletion-i18n.test.ts` (73) | **Gabung menjadi `i18n.test.ts`** | Mengimpor objek kamus dari `src/i18n/messages.ts` secara langsung (tanpa `readFileSync`), memverifikasi paritas key `en` ↔ `id`, placeholder `{...}`, dan aturan copy penting di satu tempat. |
| `health-route.test.ts` (39) & `playwright-version.test.ts` (14) | **Gabung ke `ops.test.ts`** | Pertahankan kontrak `/api/health`, `worker-bootstrap`, `ops-check`, dan penjaga kesamaan versi `playwright` selama package top-level masih ada di `package.json`. |

#### B. Ekstraksi Mock Bersama & Penggabungan File Mikro per Domain
- **`tests/unit/helpers/fake-supabase.ts` (~50 baris):** Menyatukan builder mock `SupabaseClient` (`auth.getUser`, `rpc`, chainable `.from().select().eq().order().limit().maybeSingle()`) yang saat ini ditulis ulang di **15 file unit** (~450 baris boilerplate).
- **Penggabungan 155 file unit menjadi ~40 file berbasis domain:**
  - `auth` (10 file → 3): `auth-domain-routing.test.ts`, `auth-oauth-actions.test.ts`, `auth-ui.test.tsx`.
  - `account-deletion` (7 file → 2): `account-deletion-domain-state.test.ts`, `account-deletion-service-worker.test.ts`.
  - `activity` (10 file → 3): `activity-domain.test.ts`, `activity-service-actions.test.ts`, `activity-ui.test.tsx`.
  - `project` (4 file → 1): `project-domain.test.ts`.
  - `achievement` (3 file → 1): `achievement-domain-ui.test.tsx`.
  - `evidence-storage` (14 file → 4): `storage-service.test.ts`, `evidence-domain-service.test.ts`, `document-parsers-renderers.test.ts`, `malware-scanner.test.ts`.
  - `dashboard-timeline` (5 file → 2): `dashboard.test.tsx`, `timeline.test.ts`.
  - `ai` (13 file → 4): `ai-domain.test.ts`, `ai-provider.test.ts`, `ai-service-worker.test.ts`, `ai-ui.test.tsx`.
  - `import` (18 file → 5): `import-contracts-extract.test.ts`, `import-rules-extract.test.ts`, `import-service-worker.test.ts`, `import-review-domain.test.ts`, `import-ui.test.tsx`.
  - `cv` & `cv-export` (25 file + `cv-fixtures.ts` → 7): `cv-fixtures.ts`, `cv-domain.test.ts`, `cv-service-actions.test.ts`, `cv-builder-ui.test.tsx`, `cv-export-domain.test.ts`, `cv-export-service-worker.test.ts`, `cv-export-ui.test.tsx`.
  - `ui-forms-nav` (26 file mikro T04/T27/T30 → 4): `forms-draft-conflict.test.ts`, `ui-primitives.test.tsx`, `ui-motion-loading.test.tsx`, `navigation-mobile.test.tsx`.
  - `marketing-legal` (5 file → 2): `landing.test.tsx`, `legal.test.tsx`.
  - `ops-theme-i18n` (9 file → 4): `theme.test.ts`, `i18n.test.ts`, `ops.test.ts`, `perf-aria-helpers.test.ts` (+ 2 file fixture worker thread tetap utuh).

---

### 3.3 Perampingan Browser E2E (`36 file → ~26 file`)

1. **Unifikasi Helper di `tests/e2e/helpers/` (`8 file → 4 file`):**
   - `fixture.ts` (memperluas `release-fixture.ts`): menyediakan `config()`, `admin()`, `sql()`, `createUser()`, `sessionContext()` / `storageStateFor()` (login sekali per akun/persona lalu menyalin cookie sesi — menghindari batas GoTrue lokal **30 login per 5 menit** sekaligus memangkas ~70 navigasi `/sign-in`), `seedCareer()`, `seedCv()`, `confirmFromMail()`, `expectNoOverflow()`, `writeVerificationShot()` (aktif hanya saat `WORKPULSE_WRITE_SHOTS === "1"`), dan `removeUsers()` yang bersih.
   - `workers.ts` (menggabungkan `account-deletion-worker.ts`, `ai-worker.ts`, `export-worker.ts`, dan `import-worker.ts` — 215 baris → ~75 baris): menjalankan pass worker *in-process* secara default untuk kecepatan (menghemat ratusan cold spawn proses Node `workers/run.ts --once`, seperti `beforeEach` di `cv-export.spec.ts` yang sebelumnya memicu 14 subprocess), dan menyediakan `runWorkerCliOnce()` khusus untuk smoke CLI nyata di `m5-pilot-journey.spec.ts`.
   - `accessibility.ts` dan `aria-snapshot.ts` tetap dipertahankan.
2. **Penghapusan Sleep Waktu Nyata & Duplikasi Matriks T30 (`helpers/motion-loading.ts`):**
   - Hapus loop ganda `T30 skeleton and reload` & `T30 pending and progress` dari `release-a11y.spec.ts:76-89` karena `motion-loading.spec.ts` sudah termasuk dalam project `release` yang sama; cukup audit Axe untuk komponen `ProgressStatus`, `Skeleton`, dan `SlowLoadingNotice` sekali per tema, dan gunakan `page.clock` untuk memajukan timer `3s`, `8s`, dan `30s` tanpa menunggu 35 detik waktu dinding × 4 kombinasi (**menghemat ~4 menit pada project `release`**).
3. **Gating Screenshot & Pemusatan Scan Axe:**
   - Ganti penulisan langsung `mkdirSync("docs/verification/...")` + `page.screenshot({ path: ... })` di `release-a11y.spec.ts`, `helpers/motion-loading.ts`, `cv-export.spec.ts`, `mobile-tab-bar.spec.ts`, `auth-google.spec.ts`, dan `account-deletion.spec.ts` agar memakai `writeVerificationShot()` (hanya menulis ke `docs/verification/` jika `WORKPULSE_WRITE_SHOTS=1` atau `T32_WRITE_SCREENSHOTS=1`).
   - Hapus panggilan `expectNoWcagViolations` berulang pada layar statis di spec fitur yang sudah dicakup penuh oleh matriks 20-layar × `360/1440` × `light/dark` × `en/id` di `release-a11y.spec.ts`; pertahankan Axe di spec fitur hanya pada dialog/state transisional yang tidak dibuka oleh `release-a11y.spec.ts` (mis. dialog pilih mode import S02, panel konflik S13, dialog Google reauth S12).
4. **Konsolidasi Spec Milestone Historis (`m2`, `m3`, `m4`):**
   - `m5-pilot-journey.spec.ts` tetap dipertahankan utuh sebagai E2E lifecycle lengkap dari pendaftaran email → Mailpit → import → activity → achievement → ClamAV evidence → CV builder → Gotenberg PDF → hapus akun.
   - Skenario unik di `m2-manual-journey.spec.ts` (**jalur manual penuh dari nol sampai konfirmasi achievement ketika seluruh variabel AI tidak tersedia + uji mismatch timezone `Pacific/Pago_Pago` vs `Pacific/Kiritimati`**) dipadatkan menjadi `manual-journey.spec.ts` (~180 baris, menggantikan `m2` [469], `m3` [287], dan `m4` [620] yang 90% langkahnya sudah diuji lebih dalam di `import-onboarding`, `import-review`, `ai-review`, `cv-builder`, `cv-freshness`, `cv-export`, dan `m5`).

---

### 3.4 Perampingan Integration Suite (`35 file → ~24 file`)

1. **Harness Bersama `tests/integration/support/harness.ts` (~190 baris):**
   - Menyatukan `cv-export-support.ts` (360 baris), `account-deletion-support.ts` (343 baris), `ai-usage-support.ts` (23 baris), serta boilerplate `createAccount`/`seedCareer` yang tersebar di 15 file integration lain.
   - **Batching SQL (`psql`):** Menggabungkan fungsi pemeriksaan multi-tabel (`rowsLeft`, `sentinelHits`, `fingerprint`) menjadi **satu query `UNION ALL` berformat JSON** per panggilan, memangkas 30+ eksekusi `docker exec psql` berurutan menjadi 1 panggilan (< 100 ms).
   - **Reuse Akun per Suite (`beforeAll`):** File seperti `cv-export.test.ts` (18 akun), `cv-freshness.test.ts` (15 akun), dan `cv-selection.test.ts` (13 akun) dikelompokkan agar me-reuse akun tingkat `describe` untuk skenario baca/validasi/konflik non-destruktif, dan hanya membuat akun baru untuk skenario destruktif/isolasi paralel — memangkas ~183 pembuatan akun HTTP GoTrue menjadi ~45 akun.
   - **Teardown bersih:** Menjaga aturan T23 agar tidak ada objek `workpulse-private`, baris `internal.storage_jobs`, atau `internal.account_deletions` yang bocor seusai test (`ops:check` tetap `0`).
2. **Konsolidasi & Pemangkasan Overlap dengan pgTAP + `release-ownership.test.ts`:**
   - Gabungkan `evidence-backend.test.ts` (170), `evidence-lifecycle.test.ts` (163), `evidence-pipeline.test.ts` (122), dan `evidence-scanner-real.test.ts` (23) → `evidence.test.ts` (~280 baris).
   - Gabungkan `import-staging.test.ts` (495) dan `import-renderer-real.test.ts` (36) → `import-staging.test.ts` (~380 baris).
   - Gabungkan `cv-export.test.ts` (558), `cv-export-preview.test.ts` (321), dan `cv-export-renderer-real.test.ts` (210) → `cv-export.test.ts` + `cv-export-real.test.ts` (~620 baris total setelah boilerplate dipindah ke `harness.ts` dan cek constraint SQL murni yang sudah ada di `cv_export.test.sql` dihapus).
   - Rampingkan `m2-cross-domain.test.ts` (498), `m3-assisted-entry.test.ts` (514), dan `m4-cv-output.test.ts` (751): pindahkan skenario lintas-service/concurrency/real-PDF uniknya ke file domain terkait atau satu `cross-domain-journeys.test.ts` (~350 baris), sehingga `m5-pilot-readiness.test.ts` + `cross-domain-journeys.test.ts` mewakili gate lintas-domain tanpa mengulang 1.700 baris setup yang sama.

---

## 4. Kontrak Script `package.json` Baru (`49 script → 15 script`)

Untuk menjaga ergonomi developer sekaligus memangkas 49 script `test*` yang membingungkan di `package.json`:

| Script Baru / Dipertahankan | Perintah | Fungsi |
| --- | --- | --- |
| `test` | `vitest run --configLoader native --project unit` | Seluruh unit test Node paralel (< 5 detik, tanpa browser) |
| `test:storybook` | `vitest run --config vitest.storybook.config.ts --configLoader native` | Smoke komponen Storybook di headless Chromium |
| `test:integration` | `vitest run --configLoader native --project integration` | Seluruh suite integration (atau terima argumen path file, mis. `pnpm test:integration tests/integration/cv-export.test.ts`) |
| `test:integration:ci` | `vitest run --configLoader native --project integration <daftar-supabase-only>` | Suite integration yang hanya butuh Supabase lokal (dipakai CI `database`) |
| `test:integration:release` | `vitest run --configLoader native --project integration tests/integration/release-ownership.test.ts tests/integration/release-restore.test.ts` | Gate isolasi katalog 2-akun & pemulihan penghapusan |
| `test:pdf` | `vitest run --configLoader native --project pdf` | QA PDF 60-varian dengan Gotenberg Chromium nyata |
| `test:perf` | `vitest run --configLoader native --project perf` | Benchmark p95 dataset 1.000/200/50 (dijalankan sendirian) |
| `test:ai:live` | `vitest run --configLoader native --project live` | Smoke live endpoint OpenAI-compatible (opt-in) |
| `test:e2e:build` | `node node_modules/next/dist/bin/next build` | Build produksi satu kali sebelum menjalankan grup E2E |
| `test:e2e` | `playwright test --project=smoke` | Smoke kesehatan produksi cepat (kompatibel dengan CI saat ini) |
| `test:e2e:core` | `playwright test --project=core` | Auth, App Frame, Activity, Projects, Achievements, Dashboard/Timeline, Evidence |
| `test:e2e:assisted` | `playwright test --project=assisted` | AI Consent, AI Review, Import Onboarding & Import Review |
| `test:e2e:cv` | `playwright test --project=cv` | Master CV Builder (S13), Freshness & Saved Preview/PDF Export (S14) |
| `test:e2e:account` | `playwright test --project=account` | Account Deletion (S12), Manual Journey & Full Pilot Journey (M5) |
| `test:e2e:release` | `playwright test --project=release` | Matriks A11y WCAG 2.2 AA S01–S14, Keyboard, Mobile Tab Bar, Motion/Loading, Landing & Legal |
| `test:e2e:auth-google` | `playwright test --config playwright.google.config.ts` | Alur Google OAuth PKCE dengan flag server menyala di port terpisah |
| `ops:verify-docs` | `node tests/ops/verify-release-docs.ts` | Verifikasi kesesuaian tabel `.env.example` & metrik di runbook/checklist rilis T25 |

*(Developer tetap dapat menjalankan satu file spesifik kapan saja, misalnya `pnpm exec playwright test tests/e2e/cv-export.spec.ts` atau `pnpm test:integration tests/integration/ai-review.test.ts`.)*

---

## 5. Risiko dan Mitigasi

| Risiko | Dampak | Mitigasi |
| --- | --- | --- |
| Penggabungan file unit/integration tidak sengaja menghapus test case edge-case penting | Regresi cakupan diam-diam | Fase 0 mencatat jumlah `it()`/`test()` dan daftar invariant; setiap penggabungan wajib memverifikasi selisih jumlah test hanya berasal dari daftar penghapusan eksplisit di §3.2–§3.4 yang dicatat di receipt fase. |
| Reuse akun `beforeAll` di integration mencemari state antar `it()` (mis. kuota evidence 50 MiB, limit unit AI, atau revisi CV) | False failure atau urutan test bergantung | Akun bersama hanya dipakai untuk test baca/validasi/isolasi atau di-reset state spesifiknya; test yang memutasi state terminal (hapus akun, kuota penuh, batch commit onboarding) tetap mendapat akun khusus. |
| `page.clock` di Playwright bentrok dengan polling `fetch` nyata ke server/worker | Timeout palsu pada E2E `motion-loading` | `page.clock.install()` hanya dipasang pada test timer UI deterministik (`8s` slow loading, `30s` slow progress, `4,5s` toast); test integrasi worker penuh tetap memakai waktu nyata tanpa duplikasi 4x viewport/tema. |
| Worktree lain (`t33`, `t34`) masih merujuk nama script `package.json` lama | Konflik saat rebase branch aktif | Eksekusi dilakukan di worktree terpisah dari `main`; daftar perubahan nama script didokumentasikan jelas di `README.md`, `AGENTS.md`, `docs/AGENTS.md`, dan decision record. |
| Server E2E memakai build `.next` basi ketika kode berubah | Positif/negatif palsu lokal | Secara default `playwright.config.ts` tetap menjalankan `build && start` kecuali `WORKPULSE_E2E_SKIP_BUILD=1` disetel oleh runner batch setelah `pnpm test:e2e:build`, sehingga eksekusi tunggal tidak pernah memakai `.next` basi tanpa sadar. |

---

## 6. Tahapan Ringkas & Tata Kelola Eksekusi

| Fase | Fokus | Kriteria Lulus Fase |
| --- | --- | --- |
| **Fase 0** | Baseline kuantitatif & benchmark waktu jalan awal (tanpa edit kode) | Receipt `TS01-phase0-baseline.md` merekam durasi dan angka pass/fail awal |
| **Fase 1** | Konsolidasi config Vitest (6→2), Playwright (22→2), `package.json`, & `.github/workflows/ci.yml` | Semua suite lama lulus 100% di bawah runner baru sebelum isi test diubah |
| **Fase 2** | Pembersihan test `readFileSync` fragil, `fake-supabase.ts`, `i18n.test.ts`, & penggabungan `tests/unit/` (158→~42) | `pnpm test` lulus paralel < 5 detik; `pnpm test:storybook` & `pnpm ops:verify-docs` lulus |
| **Fase 3** | Unifikasi helper E2E, `storageState`, `page.clock`, screenshot gating, & perampingan journey E2E (36→~26) | Seluruh project Playwright lulus; `git status` bersih (0 PNG tertulis); `ops:check` = 0 |
| **Fase 4** | Harness integration bersama, batch SQL, reuse akun, & perampingan overlap pgTAP (35→~24) | Seluruh integration, `test:pdf`, `db:test` lulus; `ops:check` = 0 |
| **Fase 5** | Regresi penuh, benchmark durasi akhir vs Fase 0, sinkronisasi `README.md` & `AGENTS.md` / `docs/AGENTS.md` | Bukti penghematan baris/file/waktu tercatat; **STOP untuk Gate Review read-only** |
| **Fase 6** | Draft decision record & laporan verifikasi akhir `TS01` | Dikerjakan setelah Gate Review menyatakan **PASS** tanpa P0–P2 |
