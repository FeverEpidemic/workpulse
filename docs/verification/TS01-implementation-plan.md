# Handoff TS01 Perampingan arsitektur dan suite test WorkPulse — eksekusi single-agent

> **Untuk agen pelaksana:**
> - Kerjakan fase secara berurutan (`Fase 0` → `Fase 6`) dan centang checkbox (`- [x]`) setiap selesai satu butir.
> - Jangan membuat sub-agent untuk mengedit file secara paralel di worktree yang sama. Jangan melompati fase. Bila ragu atau menemui kondisi tak terduga, baca §8 (stop conditions) sebelum berimprovisasi.
> - **Dilarang menyentuh kode produk:** tidak boleh ada perubahan pada `src/**`, `workers/**`, `supabase/migrations/**`, `supabase/tests/database/**`, `tests/pdf/**`, `tests/perf/**`, atau `tests/live/**`.
> - Setiap penghapusan atau penggabungan test wajib dicatat dengan angka sebelum/sesudah yang nyata di receipt fase `docs/verification/TS01-phaseN-<slug>.md`. Jangan pernah menghapus test diam-diam di luar tabel kontrak §3.

- Tanggal: 18 Desember 2026
- Status saat plan ditulis: **TODO**
- Jenis task: infrastruktur pengujian (`TS01`), di luar penomoran fitur produk `T01–T34` (sejajar dengan `CI01`). Tanpa migration database, tanpa dependency npm baru, tanpa perubahan perilaku aplikasi.
- Dependensi: `T01–T32` **DONE** di `origin/main` (`f9a4681`). Perhatikan ada worktree aktif lain (`.claude/worktrees/t33-*` dan `.claude/worktrees/t34-*`); kerjakan `TS01` di worktree tersendiri dari `origin/main` agar tidak mengganggu sesi lain.
- Spec yang mengikat: `docs/superpowers/specs/2026-12-18-test-suite-slimming-design.md` (selanjutnya disebut **Spec**). Bila detail teknis di dokumen ini lebih spesifik daripada Spec, dokumen ini yang diikuti.
- Eksekutor: satu agent, semua fase berurutan.
- Reviewer: Gate review read-only wajib setelah **Fase 5**. **Fase 6** (draft decision & ringkasan verifikasi) baru dikerjakan setelah gate menyatakan **PASS** tanpa temuan P0–P2.
- Acuan yang wajib diverifikasi di Fase 0:
  - `AGENTS.md` (dan salinan identiknya `docs/AGENTS.md`) bagian *Verifikasi*.
  - `package.json:11-79` (49 script `test*` saat baseline).
  - `.github/workflows/ci.yml:27-210` (filter `release_docs`, instalasi Chromium ganda di `checks`, 12 eksekusi serial `pnpm test:integration:*` di `database`).
  - Ke-22 file `playwright*.config.ts` dan ke-6 file `vitest*` di root.
  - `supabase/tests/database/release_catalog.test.sql` dan `tests/integration/release-ownership.test.ts` (penjaga utama katalog & isolasi 2-akun).
  - Runbook container lokal: `docs/verification/T10-scanner-runbook.md`, `docs/verification/T15-renderer-runbook.md`, `docs/verification/T21-pdf-renderer-runbook.md`.

**Goal:** Mengurangi beban pemeliharaan dan waktu jalan suite test WorkPulse dari **297 file (50.043 baris, 49 script `test*`, 22 kompilasi `next build` terpisah)** menjadi **~135 file (~38.400 baris total / pemangkasan ~31% kode test TypeScript, 17 script `test*`, 1 kali `next build`, unit test paralel < 5 detik, dan penghematan 65–80% waktu eksekusi)** dengan kompatibilitas penuh Windows + Linux serta **nol penurunan cakupan keamanan, RLS, idempotensi, revisi, worker lease, dan PDF QA**.

**Architecture:**
1. **Satu `vitest.config.ts` berbasis `projects`** (`unit` paralel multi-core, `integration`, `pdf`, `perf`, `live`) + satu `vitest.storybook.config.ts` terpisah untuk browser Storybook.
2. **Satu `playwright.config.ts` lintas-platform berbasis `projects`** (`smoke`, `core`, `assisted`, `cv`, `account`, `release`) dengan perintah `node node_modules/next/dist/bin/next` dan dukungan `WORKPULSE_E2E_SKIP_BUILD=1` setelah build tunggal, ditambah satu `playwright.google.config.ts` tipis (~25 baris) khusus flag `WORKPULSE_AUTH_GOOGLE_ENABLED=true`.
3. **Konsolidasi `tests/unit/`** dari 158 file mikro menjadi ~42 file kohesif per domain, didukung `tests/unit/helpers/fake-supabase.ts` dan `tests/unit/i18n.test.ts`, serta pemindahan pemeriksa Markdown `release-docs` ke `tests/ops/verify-release-docs.ts`.
4. **Unifikasi harness E2E (`tests/e2e/helpers/{fixture,workers}.ts`)** dengan caching `storageState` per persona, worker *in-process*, `page.clock` untuk timer UI lambat, dan gating penulisan screenshot di balik `WORKPULSE_WRITE_SHOTS=1`.
5. **Unifikasi harness Integration (`tests/integration/support/harness.ts`)** dengan query SQL `UNION ALL` tunggal (menggantikan puluhan loop `docker exec psql`), reuse akun tingkat `describe`, dan pemangkasan pengujian murni constraint SQL yang sudah dijamin pgTAP + `release-ownership.test.ts`.

---

## 0. Cara Memakai Handoff Ini & Quirk Lingkungan Lokal

Baca seluruh dokumen ini dan Spec sampai selesai sebelum menjalankan Fase 0. Di akhir setiap fase, tulis **receipt** `docs/verification/TS01-phaseN-<slug>.md` yang memuat: tujuan fase, daftar file dibuat/diubah/dihapus, command yang dijalankan beserta **exit code, angka pass/fail, dan durasi aktual (detik)**, selisih terhadap baseline Fase 0, serta langkah berikutnya.

### 0.1 Quirk Lingkungan Lokal (Wajib Dipatuhi)

1. **Shell Windows PowerShell 5.1:** Jangan gunakan operator `&&` atau `||`, dan jangan mem-pipe proses test ke `Select-Object -First` (akan memutus pipa dan membunuh proses runner). Tangkap output atau biarkan selesai penuh.
2. **Kredensial Supabase Lokal:** `.env.local` tidak menyimpan `SUPABASE_SECRET_KEY`. Ambil `SERVICE_ROLE_KEY` dari `pnpm exec supabase status -o env` dan set ke `$env:SUPABASE_SECRET_KEY` pada sesi shell yang menjalankan test integration/E2E. Jangan pernah mencetak nilai key ke terminal, log, atau receipt.
3. **Bersihkan Env AI Harness Sebelum E2E:** Kosongkan `$env:AI_AGENT = $null; $env:ANTHROPIC_BASE_URL = $null` sebelum menjalankan E2E agar penjaga jalur manual tanpa AI tidak gagal palsu. Jangan melemahkan assertion penjaga tersebut.
4. **Stack Supabase Lokal Bersama Lintas Worktree:** Jalankan `pnpm db:start` / `pnpm db:stop` **hanya dari checkout utama** `D:\Project\WorkPulse` (tempat `supabase/.temp/*-version` berada). **Dilarang keras menjalankan `pnpm db:reset`.** Pastikan `docker ps` memuat `storage-api:v1.80.2`, `workpulse-t10-clamav` (`:13310`), `workpulse-t15-gotenberg` (`:13400`), dan `workpulse-t21-pdf` (`:13401`) sebelum menjalankan suite yang membutuhkan scanner/renderer nyata.
5. **Batas Rate Limit GoTrue Lokal:** Supabase Auth lokal membatasi sekitar **30 login password per 5 menit**. Caching `storageState` (E2E) dan reuse akun `beforeAll` (integration) di Fase 3–4 sekaligus mencegah kegagalan flaky akibat limit ini.
6. **Penghapusan Akun Test Berisi Data:** Akun test yang memiliki baris karier atau objek Storage tidak bisa dihapus hanya dengan `admin.auth.admin.deleteUser` karena FK `RESTRICT`; gunakan helper pembersihan yang menjalankan jalur purge/penghapusan objek hingga `pnpm ops:check` tetap melaporkan `0` pada semua metrik.
7. **ESLint & Direktori `.claude/`:** Jika dijalankan dari checkout yang memiliki `.claude/worktrees/*/.next`, pastikan `eslint` tidak memindai artefak worktree lain (kerjakan di worktree bersih di luar `.claude/` atau pastikan ignore bekerja).
8. **Paritas `AGENTS.md`:** Setiap perubahan daftar script di `AGENTS.md` pada Fase 5 **wajib** disalin identik byte-for-byte ke `docs/AGENTS.md`.
9. **Line Ending CRLF (`core.autocrlf=true`):** Normalisasi `\r\n` → `\n` pada perbandingan snapshot teks/ARIA.

---

## 1. Acceptance Inti TS01

`TS01` dinyatakan lulus hanya bila ke-12 bukti objektif berikut tercatat dengan angka aktual di receipt:

1. **Nol perubahan kode produk & pgTAP:** `git diff origin/main -- src/ workers/ supabase/ tests/pdf/ tests/perf/ tests/live/` menghasilkan **0 baris diff**.
2. **Konfigurasi runner ramping & lintas-platform:** Di root hanya tersisa **4 file config test** (`playwright.config.ts`, `playwright.google.config.ts`, `vitest.config.ts`, `vitest.storybook.config.ts` + `vitest.shims.d.ts`). Grep terhadap `next\.CMD` atau `node_modules\\` di seluruh config menghasilkan **0 kecocokan**.
3. **Satu kali build E2E & bebas hardcode port:** Grep `127\.0\.0\.1:30[0-9]{2}` di `tests/e2e/**/*.ts` menghasilkan **0 kecocokan** (semua memakai `baseURL` project atau path relatif). Menjalankan `pnpm test:e2e:build` diikuti beberapa project Playwright dengan `WORKPULSE_E2E_SKIP_BUILD=1` terbukti tidak memicu `next build` ulang.
4. **Unit suite cepat, paralel, & bebas Chromium:** `pnpm test` berjalan tanpa menyalakan browser Playwright, jumlah file di `tests/unit/` turun dari **158 menjadi ≤ 45 file**, dan waktu eksekusi `pnpm test` lokal tercatat **< 5 detik** (dibandingkan baseline Fase 0).
5. **Storybook & pemeriksa dokumen terpisah bersih:** `pnpm test:storybook` lulus untuk ke-9 file `.stories.tsx`, dan `pnpm ops:verify-docs` lulus memeriksa `T25-release-runbook.md` serta `T25-release-checklist.md`. Mencoba pengeditan simulasi komentar di `globals.css` atau checkbox di checklist rilis tidak lagi mematahkan `pnpm test`.
6. **Working tree bersih seusai E2E:** Setelah menjalankan `pnpm test:e2e:release`, `pnpm test:e2e:cv`, `pnpm test:e2e:account`, dan `pnpm test:e2e:auth-google` tanpa `WORKPULSE_WRITE_SHOTS=1`, `git status --short` tetap bersih (**0 file PNG/WebM di `docs/verification/` termodifikasi**). Dengan `WORKPULSE_WRITE_SHOTS=1` pada satu spec uji, file screenshot terbukti tetap tertulis sebagaimana mestinya (lalu dikembalikan dengan `git checkout`).
7. **Eliminasi sleep waktu dinding di `release`:** Project `release` menggunakan `page.clock` untuk batas waktu lambat (`8s` / `30s` / `4,5s`) tanpa duplikasi loop 4x antara `release-a11y.spec.ts` dan `motion-loading.spec.ts`, memangkas durasi `pnpm test:e2e:release` minimal **50%** dibanding baseline Fase 0.
8. **Batching SQL & reuse akun Integration:** `tests/integration/support/harness.ts` menggantikan `cv-export-support.ts`, `account-deletion-support.ts`, dan `ai-usage-support.ts`; pemeriksaan multi-tabel (`rowsLeft`, `sentinelHits`) berjalan dalam **1 eksekusi SQL per fungsi** (bukan loop per tabel), dan jumlah file `tests/integration/` turun dari **35 menjadi ≤ 25 file**.
9. **Jaminan keamanan & katalog 100% utuh:** `pnpm db:test` (21 file pgTAP, ~1.725 assertion), `pnpm db:lint`, `pnpm test:integration:release` (`release-ownership.test.ts` + `release-restore.test.ts`), `pnpm test:pdf`, dan `pnpm test:perf` semuanya lulus tanpa satu pun assertion dilemahkan.
10. **Kesehatan operasional database bersih (`0` bocoran):** Seusai seluruh rangkaian integration dan E2E dijalankan, `pnpm ops:check` keluar dengan exit code `0` dan ke-8 metrik `get_operational_health()` bernilai `0` (serta tidak ada sisa akun test baru di `auth.users`).
11. **Workflow CI bersih:** `.github/workflows/ci.yml` tidak lagi menginstal Chromium ganda di job `checks`, tidak memiliki filter `release_docs`, dan menjalankan suite integration Supabase-only di job `database` dalam maksimal 2 proses Vitest. Validasi YAML/syntax bersih.
12. **Gate dasar & paritas dokumen:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm worker:check` exit `0`; `AGENTS.md` dan `docs/AGENTS.md` identik; `README.md` mencerminkan tabel script baru secara akurat.

---

## 2. Scope dan Keputusan Implementasi yang Dibekukan

### 2.1 Dalam Scope
- Konsolidasi `vitest*.config.ts` (6→2+shim), `playwright*.config.ts` (22→2), script `package.json`, dan `.github/workflows/ci.yml`.
- Pemindahan `tests/unit/release-docs.test.ts` → `tests/ops/verify-release-docs.ts`.
- Pembuatan `tests/unit/helpers/fake-supabase.ts`, `tests/unit/i18n.test.ts`, dan konsolidasi `tests/unit/**` (158→~42 file).
- Pembuatan `tests/e2e/helpers/{fixture,workers}.ts`, penghapusan 4 file `*-worker.ts` lama + `release-fixture.ts` (dilebur ke `fixture.ts`), penerapan `storageState`, `page.clock`, screenshot gating, dan konsolidasi `m2`/`m3`/`m4` E2E → `manual-journey.spec.ts` (36→~26 file).
- Pembuatan `tests/integration/support/harness.ts`, penghapusan support lama yang terduplikasi, batching SQL, reuse akun `beforeAll`, serta konsolidasi suite integration yang overlap (35→~24 file).
- Pembaruan dokumentasi pada `README.md`, `AGENTS.md`, `docs/AGENTS.md`, receipt `TS01-phase0..5`, draft decision, dan ringkasan verifikasi.

### 2.2 Keputusan Teknis yang Dibekukan
1. **Tidak ada perubahan di `src/`, `workers/`, atau `supabase/`:** Bahkan file `.stories.tsx` di `src/components/ui/` dibiarkan apa adanya; pemisahan Storybook cukup dilakukan melalui `vitest.storybook.config.ts`.
2. **Perintah server Next.js lintas-platform:** Gunakan `node node_modules/next/dist/bin/next` (berjalan identik di Windows PowerShell maupun Ubuntu GitHub Actions tanpa `.CMD`).
3. **Mekanisme Build-Once Aman di `playwright.config.ts`:**
   - Default `PORT = Number(process.env["WORKPULSE_E2E_PORT"] ?? "3100")` untuk `playwright.config.ts` dan `3101` untuk `playwright.google.config.ts` (agar tidak bentrok dengan `pnpm dev` di port `3000`).
   - `const skipBuild = process.env["WORKPULSE_E2E_SKIP_BUILD"] === "1" && existsSync(".next/BUILD_ID");`
   - `command: skipBuild ? \`node node_modules/next/dist/bin/next start --port \${PORT}\` : \`node node_modules/next/dist/bin/next build && node node_modules/next/dist/bin/next start --port \${PORT}\``
   - `reuseExistingServer: !process.env["CI"] && process.env["WORKPULSE_E2E_REUSE"] === "1"`.
   - Dengan pola ini: menjalankan satu script `pnpm test:e2e:core` secara mandiri tetap aman (otomatis build bila belum `SKIP_BUILD`), sedangkan menjalankan batch regresi penuh cukup memanggil `pnpm test:e2e:build` sekali lalu `WORKPULSE_E2E_SKIP_BUILD=1` untuk semua project berikutnya!
4. **Sanitasi `webEnv` Universal:** `playwright.config.ts` mengekspor fungsi `buildCleanWebEnv(port, extra)` yang membuang semua env berawalan `WORKPULSE_AI_`, `WORKPULSE_OPENAI_`, `WORKPULSE_DOCX_`, `WORKPULSE_GOTENBERG_`, dan `WORKPULSE_PDF_`, serta menyetel `WORKPULSE_SITE_URL: baseURL`. `playwright.google.config.ts` memanggil fungsi yang sama dengan `{ WORKPULSE_AUTH_GOOGLE_ENABLED: "true" }`.
5. **In-Process Worker untuk E2E Cepat, CLI Subprocess Tetap Diuji di `M5`:** `tests/e2e/helpers/workers.ts` memanggil `runAiWorkerOnce`, `runEvidenceWorkerOnce`, `runImportWorkerOnce`, `runExportWorkerOnce`, dan `runAccountDeletionWorkerOnce` secara *in-process* (pola yang sudah terbukti di `m2-manual-journey.spec.ts` dan `account-deletion-support.ts`), sedangkan `runWorkerCliOnce()` (spawn `node workers/run.ts --once`) tetap dipakai di `m5-pilot-journey.spec.ts` sehingga jalur bootstrap CLI worker nyata tetap terbukti end-to-end.
6. **Gating Screenshot Konsisten:** Satu helper `writeVerificationShot(targetOrPage, path, options)` di `tests/e2e/helpers/fixture.ts` hanya menulis ke `docs/verification/*-screenshots/` bila `process.env["WORKPULSE_WRITE_SHOTS"] === "1" || process.env["T32_WRITE_SCREENSHOTS"] === "1"`. Lampiran `testInfo.attach(...)` pada kegagalan atau trace `on-first-retry` Playwright tetap aktif untuk debugging.
7. **Skenario Unik `M2` Tidak Boleh Hilang:** Saat melebur `m2-manual-journey.spec.ts`, `m3-assisted-journey.spec.ts`, dan `m4-cv-journey.spec.ts` menjadi `tests/e2e/manual-journey.spec.ts`:
   - Pertahankan **penjaga ketiadaan env AI** di server web dan perjalanan manual dari onboarding → project → activity → standalone & derived achievement confirm → evidence → dashboard → timeline.
   - Pertahankan **uji mismatch timezone profil vs browser (`Pacific/Pago_Pago` vs `Pacific/Kiritimati`)** (boleh di `manual-journey.spec.ts` atau `activity-ui.spec.ts`).
8. **Urutan Eksekusi Integration CI:** `account-deletion.test.ts` dan `retention.test.ts` tetap dijalankan pada proses pertama sebelum 11 file Supabase-only lainnya (`pnpm test:integration:ci`), karena worker penghapusan mengambil satu `storage_jobs` per putaran dan tidak boleh terhalang sisa job dari suite lain.

### 2.3 Di Luar Scope
- Memperbaiki temuan audit UI (`globals.css`, sticky save bar, modal project, filter achievements, dll.) — dikerjakan pada task UI terpisah setelah `TS01` selesai.
- Mengubah skema database, RPC, atau file `.test.sql` pgTAP.
- Menyalakan E2E penuh ber-container ClamAV/Gotenberg di setiap PR `ci.yml` (tetap smoke E2E di `ci.yml` agar waktu tunggu PR cepat, namun semua config kini siap Linux bila workflow nightly ditambahkan nanti).

---

## 3. Kontrak Teknis Pemetaan File

### 3.1 Pemetaan Konsolidasi `tests/unit/` (`158 file → 42 file`)

Seluruh assertion perilaku domain dan SSR komponen dipertahankan; hanya kode yang secara eksplisit tercantum pada kolom **Dihapus / Dipangkas** yang boleh dibuang:

| File Target di `tests/unit/` | Sumber File Lama yang Digabung | Dihapus / Dipangkas |
| --- | --- | --- |
| `helpers/fake-supabase.ts` *(baru)* | Ekstraksi builder `fakeClient` dari 15 file service/action | Menghapus ~400 baris duplikasi mock client |
| `fixtures/parser-hang-thread.ts`, `fixtures/parser-oom-thread.ts`, `cv-fixtures.ts` | Tetap utuh (3 file fixture) | Tidak ada |
| `auth-domain-routing.test.ts` | `accept-language.test.ts`, `auth-errors.test.ts`, `auth-routing.test.ts`, `oauth-session.test.ts`, `recovery-session.test.ts`, `root-destination.test.ts`, `request-context-deleting.test.ts`, `supabase-admin-config.test.ts` | Tidak ada |
| `auth-actions.test.ts` | `auth-confirm-oauth.test.ts`, `auth-google-action.test.ts`, `account-reauthenticate.test.ts` | Gunakan `fake-supabase.ts` |
| `auth-ui.test.tsx` | `auth-google-ui.test.tsx`, `sign-in-mode.test.tsx` | Tidak ada |
| `account-deletion-domain.test.ts` | `account-deletion-domain.test.ts`, `delete-account-state.test.ts` | Tidak ada |
| `account-deletion-service-worker.test.ts` | `account-deletion-actions.test.ts`, `account-deletion-service.test.ts`, `account-deletion-worker.test.ts` | Gunakan `fake-supabase.ts` |
| `activity-domain.test.ts` | `activity-action-contract.test.ts`, `activity-before-input.test.ts`, `activity-cursor.test.ts`, `activity-date.test.ts`, `activity-display.test.ts`, `activity-validation.test.ts` | Tidak ada |
| `activity-service.test.ts` | `activity-context-service.test.ts`, `activity-service.test.ts` | Gunakan `fake-supabase.ts` |
| `activity-ui.test.tsx` | `activity-context-ui.test.tsx` | Tidak ada |
| `project-domain.test.ts` | `project-cursor.test.ts`, `project-display.test.ts`, `project-filters.test.ts`, `project-validation.test.ts` | Tidak ada |
| `achievement-domain-ui.test.tsx` | `achievement-domain.test.ts`, `achievement-filters.test.ts`, `achievement-import-provenance-ui.test.tsx` | Tidak ada |
| `storage-service.test.ts` | `private-storage-service.test.ts`, `storage-download-options.test.ts`, `storage-object-key.test.ts` | Tidak ada |
| `evidence-domain-service.test.ts` | `evidence-attachments-ui.test.tsx`, `evidence-file-inspection.test.ts`, `evidence-http.test.ts`, `evidence-service-lifecycle.test.ts`, `evidence-worker.test.ts` | Tidak ada |
| `document-parsers-renderers.test.ts` | `docx-renderer.test.ts`, `docx-text.test.ts`, `parse-in-thread.test.ts`, `pdf-renderer.test.ts` | Tidak ada |
| `malware-scanner.test.ts` | `clamav-scanner.test.ts`, `malware-scanner.test.ts` | Tidak ada |
| `dashboard.test.tsx` | `dashboard-links.test.ts`, `dashboard-service.test.ts`, `dashboard-view.test.tsx` | Gunakan `fake-supabase.ts` |
| `timeline.test.ts` | `timeline-build.test.ts`, `timeline-filters.test.ts` | Tidak ada |
| `ai-domain.test.ts` | `ai-analysis-view.test.ts`, `ai-apply-mapping.test.ts`, `ai-contracts.test.ts`, `ai-minimize.test.ts`, `detect-result.test.ts` | Hapus regex `readFileSync` atas file `.sql` migrasi lama di `ai-contracts.test.ts` |
| `ai-provider.test.ts` | `ai-provider-resolve.test.ts`, `fake-provider.test.ts`, `openai-provider.test.ts` | Tidak ada |
| `ai-service-worker.test.ts` | `ai-analysis-route.test.ts`, `ai-job-service.test.ts`, `ai-review-service.test.ts`, `ai-worker.test.ts` | Gunakan `fake-supabase.ts` |
| `ai-ui.test.tsx` | `ai-analysis-panel.test.tsx`, `ai-usage-limits.test.tsx` | Hapus regex `readFileSync` atas file `.sql` migrasi lama di `ai-usage-limits.test.tsx:16,22-33` |
| `import-contracts-extract.test.ts` | `import-commit-contracts.test.ts`, `import-extract-result.test.ts`, `import-file-inspection.test.ts`, `import-review-retention.test.ts`, `import-view.test.ts` | Tidak ada |
| `import-rules-extract.test.ts` | `import-rules-extract.test.ts` | Tetap mandiri (280 baris domain parser) |
| `import-service-worker.test.ts` | `import-review-actions.test.ts`, `import-review-route.test.ts`, `import-review-service.test.ts`, `import-review-view-service.test.ts`, `import-service.test.ts`, `import-worker.test.ts` | Gunakan `fake-supabase.ts` |
| `import-review-domain.test.ts` | `import-review-edit.test.ts`, `import-review-view.test.ts` | Tidak ada |
| `import-ui.test.tsx` | `import-entry-points.test.tsx`, `import-mode-dialog.test.tsx`, `import-review-ui.test.tsx`, `import-start-ui.test.tsx` | Hapus blok `readdirSync` grep key terhapus di `import-mode-dialog.test.tsx:155-183` |
| `cv-domain.test.ts` | `cv-builder-state.test.ts`, `cv-contracts.test.ts`, `cv-draft.test.ts`, `cv-freshness.test.ts`, `cv-labels.test.ts`, `cv-outline.test.ts`, `cv-preview.test.ts`, `cv-resolve.test.ts`, `cv-selection.test.ts` | Tidak ada |
| `cv-service-actions.test.ts` | `cv-actions.test.ts`, `cv-service.test.ts` | Gunakan `fake-supabase.ts` |
| `cv-builder-ui.test.tsx` | `cv-builder-ui.test.tsx`, `profile-record-deep-link.test.tsx` | Tidak ada |
| `cv-export-domain.test.ts` | `cv-export-domain.test.ts`, `cv-export-page-state.test.ts`, `cv-export-view.test.ts`, `cv-print-template.test.ts`, `export-name-match.test.ts`, `export-pdf-verify.test.ts` | Tidak ada |
| `cv-export-service-worker.test.ts` | `cv-export-actions.test.ts`, `cv-export-service.test.ts`, `cv-export-status-route.test.ts`, `export-worker.test.ts` | Gunakan `fake-supabase.ts`; satukan tabel `mapCvDatabaseError` duplikat |
| `cv-export-ui.test.tsx` | `cv-export-page-ui.test.tsx` | Tidak ada |
| `forms-domain.test.ts` | `action-result.test.ts`, `conflict-mapping.test.ts`, `field-error-binding.test.ts`, `operation-key.test.ts`, `partial-date.test.ts`, `profile-validation.test.ts`, `session-draft.test.ts`, `unsaved-navigation.test.ts`, `url-filters.test.ts` | Tidak ada |
| `ui-motion-loading.test.tsx` | `button-pending.test.tsx`, `dialog-motion.test.tsx`, `initials-avatar.test.tsx`, `just-added-highlight.test.ts`, `loading-pages.test.tsx`, `navigation-loading-store.test.ts`, `navigation-pending.test.tsx`, `progress-status.test.tsx`, `progress-status-view.test.ts`, `slow-loading-notice.test.tsx`, `toast-lifecycle.test.ts` | Hapus 6 baris `readFileSync` grep `useFormStatus` di `button-pending.test.tsx:28-33` |
| `navigation-mobile.test.tsx` | `mobile-navigation-ui.test.tsx`, `mobile-sheets-ui.test.tsx`, `navigation-routes.test.ts`, `use-scroll-chrome.test.ts` | **Hapus** `floating-tab-bar-css.test.ts` & `mobile-navigation-i18n.test.ts` |
| `landing-legal.test.tsx` | `hero-story-state.test.ts`, `landing-markup.test.tsx`, `legal-content.test.ts`, `legal-markup.test.tsx`, `reveal-state.test.ts` | **Hapus** `landing-css.test.ts`; pangkas parser Markdown `legal-content.test.ts:28-74` |
| `theme.test.ts` | `theme-contrast.test.ts`, `theme-preference.test.ts`, `motion-tokens.test.ts` | Hapus 50 baris kalkulator kontras duplikat di `theme-preference.test.ts`; tambahkan 5 baris guard anti-`gradient` |
| `i18n.test.ts` | `account-deletion-i18n.test.ts`, `cv-export-i18n.test.ts`, `landing-copy.test.ts`, `motion-copy.test.tsx` | Impor langsung objek dictionary `src/i18n/messages.ts` tanpa `readFileSync`; cek paritas semua key `en` ↔ `id` & placeholder `{...}` |
| `ops.test.ts` | `aria-snapshot-compare.test.ts`, `health-route.test.ts`, `ops-check.test.ts`, `perf-stats.test.ts`, `playwright-version.test.ts`, `worker-bootstrap.test.ts` | Pindahkan `release-docs.test.ts` ke `tests/ops/verify-release-docs.ts` |

### 3.2 Pemetaan Konsolidasi `tests/e2e/` (`36 file → 27 file`)

- **Helpers (`8 → 4`):**
  - `helpers/fixture.ts` ← peleburan `helpers/release-fixture.ts` + utilitas bersama (`config`, `admin`, `sql`, `createUser`, `storageStateFor`, `contextWithUser`, `seedCareer`, `seedCv`, `confirmFromMail`, `expectNoOverflow`, `writeVerificationShot`, `removeUsers`).
  - `helpers/workers.ts` ← peleburan `helpers/account-deletion-worker.ts`, `helpers/ai-worker.ts`, `helpers/export-worker.ts`, `helpers/import-worker.ts`.
  - `helpers/accessibility.ts` dan `helpers/aria-snapshot.ts` tetap dipertahankan.
  - `helpers/motion-loading.ts` dirampingkan memakai `page.clock` untuk batas waktu lambat dan `writeVerificationShot`.
- **Specs (`28 → 23–25`):**
  - Peleburan `m2-manual-journey.spec.ts` (469), `m3-assisted-journey.spec.ts` (287), dan `m4-cv-journey.spec.ts` (620) → `manual-journey.spec.ts` (~180 baris, menjaga skenario manual penuh tanpa AI + mismatch timezone `Pago_Pago`/`Kiritimati`, sementara alur assisted/CV/pilot penuh dijaga oleh spec fitur terkait + `m5-pilot-journey.spec.ts`).
  - Peleburan `evidence-api.spec.ts` (96) + `evidence-ui.spec.ts` (271) → `evidence.spec.ts` (~250 baris).
  - Seluruh 20+ spec fitur lainnya direfaktor agar mengimpor setup dari `helpers/fixture.ts` & `helpers/workers.ts` (menghapus ~1.500 baris boilerplate `createUser`/`signIn`/`config` lokal), menggunakan `storageStateFor` untuk test non-login, mengganti penulisan screenshot langsung dengan `writeVerificationShot`, serta memangkas scan Axe statis yang duplikat dengan `release-a11y.spec.ts`.

### 3.3 Pemetaan Konsolidasi `tests/integration/` (`35 file → 24 file`)

- **Support (`4 → 2`):**
  - `support/harness.ts` ← peleburan `account-deletion-support.ts` (343), `cv-export-support.ts` (360), dan `ai-usage-support.ts` (23), dengan `rowsLeft` & `sentinelHits` berbasis satu query `UNION ALL` SQL.
  - `openai-stub.ts` (94) tetap utuh.
- **Test Files (`31 → 22`):**
  - **Tetap mandiri & utuh:** `release-ownership.test.ts`, `release-restore.test.ts`, `account-deletion.test.ts`, `retention.test.ts`, `product-events.test.ts`, `private-storage.test.ts`, `activity-persistence.test.ts`, `project-context.test.ts`, `achievement-lifecycle.test.ts`, `dashboard-timeline.test.ts`, `ai-jobs.test.ts`, `ai-usage-limits.test.ts`, `ai-review.test.ts`, `import-commit.test.ts`, `import-review-ui.test.ts`, `cv-selection.test.ts`, `cv-builder.test.ts`, `cv-freshness.test.ts`, `m5-pilot-readiness.test.ts` (masing-masing dirampingkan dari boilerplate `createAccount` lokal ke `support/harness.ts`, reuse akun `beforeAll` untuk test baca/non-destruktif, dan penghapusan skenario RLS 2-akun dasar yang sudah dicakup `release-ownership.test.ts` + pgTAP).
  - **Digabung:**
    - `evidence-backend.test.ts` + `evidence-lifecycle.test.ts` + `evidence-pipeline.test.ts` + `evidence-scanner-real.test.ts` → `evidence.test.ts`.
    - `import-staging.test.ts` + `import-renderer-real.test.ts` → `import-staging.test.ts`.
    - `cv-export.test.ts` + `cv-export-preview.test.ts` + `cv-export-renderer-real.test.ts` → `cv-export.test.ts`.
    - `m2-cross-domain.test.ts` + `m3-assisted-entry.test.ts` + `m4-cv-output.test.ts` → `cross-domain.test.ts` (hanya menyimpan skenario lintas-service, propagasi revisi/freshness→PDF nyata, dan race lintas-domain yang belum ada di file domain tunggal).

---

## 4. Ringkasan Perubahan Struktur File

| Aksi | Path |
| --- | --- |
| **Delete** | 20 file `playwright.<fitur>.config.ts` (`account-deletion`, `achievements`, `activity`, `ai-review`, `ai`, `auth-google`, `auth`, `cv-export`, `cv-freshness`, `cv`, `dashboard`, `evidence`, `import-review`, `import`, `m2`, `m3`, `m4`, `m5`, `projects`, `ui`) dan 4 file `vitest.{integration,live,pdf,perf}.config.ts` |
| **Create / Modify** | `playwright.config.ts` (6 project), `playwright.google.config.ts` (tipis, flag Google), `vitest.config.ts` (5 project Node), `vitest.storybook.config.ts` (Storybook browser), `package.json` (hanya bagian `scripts`), `.github/workflows/ci.yml` |
| **Create** | `tests/ops/verify-release-docs.ts`, `tests/unit/helpers/fake-supabase.ts`, `tests/unit/i18n.test.ts`, `tests/e2e/helpers/{fixture,workers}.ts`, `tests/e2e/manual-journey.spec.ts`, `tests/integration/support/harness.ts`, `tests/integration/{evidence,cross-domain}.test.ts` |
| **Consolidate / Delete** | File mikro `tests/unit/*` sesuai tabel §3.1, helper/spec `tests/e2e/*` sesuai §3.2, dan support/test `tests/integration/*` sesuai §3.3 |
| **Modify (Fase 5)** | `README.md`, `AGENTS.md`, `docs/AGENTS.md` |
| **Create (Dokumen)** | `docs/verification/TS01-phase{0..5}-*.md`, `docs/verification/TS01-test-suite-slimming.md` (Fase 6), `docs/decisions/0045-ts01-test-suite-slimming.md` (Fase 6, nomor dicek) |

---

## 5. Fase Eksekusi

### Fase 0 — Baseline Kuantitatif & Benchmark Waktu Awal (Tanpa Edit Kode)

- [x] Buat worktree baru yang bersih dari `origin/main` (mis. branch `claude/ts01-test-slimming` di luar `.claude/worktrees` atau sesuai setup worktree bersih), lalu jalankan `pnpm install --frozen-lockfile`. Cherry-pick commit dokumen Spec & Plan `TS01` bila belum berada di `origin/main`.
- [x] Pastikan stack lokal Supabase dan ketiga container pendukung (`workpulse-t10-clamav`, `workpulse-t15-gotenberg`, `workpulse-t21-pdf`) aktif dari checkout utama (§0.1). Jalankan `pnpm ops:check` dan pastikan keluar `0` sebelum mulai.
- [x] Hitung dan catat baseline awal: jumlah file & baris per layer (`playwright*.config.ts`, `vitest*.config.ts`, `tests/unit`, `tests/integration`, `tests/e2e`, `supabase/tests/database`), serta jumlah script `test*` di `package.json`.
- [x] Ukur durasi aktual (`Measure-Command`) dan jumlah test lulus untuk:
  - `pnpm lint` dan `pnpm typecheck`
  - `pnpm test` (catat waktu unit + Storybook browser secara keseluruhan)
  - `pnpm db:test` dan `pnpm db:lint`
  - Sampel integration representatif: `pnpm test:integration:account-deletion`, `pnpm test:integration:cv-export`, `pnpm test:integration:release`
  - Sampel E2E representatif: `pnpm test:e2e`, `pnpm test:e2e:release`, `pnpm test:e2e:cv-export`, `pnpm test:e2e:auth-google` (kembalikan screenshot yang tertimpa dengan `git checkout -- docs/verification/`)
- [x] Tulis receipt `docs/verification/TS01-phase0-baseline.md` berisi seluruh angka dan durasi baseline, lalu commit dokumen receipt tersebut.

### Fase 1 — Konsolidasi Runner Vitest, Playwright, `package.json` & CI (Tanpa Mengubah Isi Test)

Tujuan fase ini adalah menyatukan runner terlebih dahulu dan membuktikan **semua test yang ada tetap hijau** sebelum satu pun test digabung atau dipangkas.

- [x] Buat `vitest.storybook.config.ts` untuk project Storybook browser, dan perbarui `vitest.config.ts` menjadi multi-project (`unit` tanpa `maxWorkers: 1`, `integration`, `pdf`, `perf`, `live`). Hapus `vitest.{integration,live,pdf,perf}.config.ts`.
- [x] Perbarui 14 file E2E yang masih menyimpan literal `http://127.0.0.1:30xx` agar membaca `testInfo.project.use.baseURL` (atau origin dari `baseURL`).
- [x] Tulis `playwright.config.ts` baru dengan 6 project (`smoke`, `core`, `assisted`, `cv`, `account`, `release`), perintah lintas-platform `node node_modules/next/dist/bin/next`, dukungan `WORKPULSE_E2E_SKIP_BUILD=1`, dan filter universal `buildCleanWebEnv`. Tulis `playwright.google.config.ts` tipis untuk `auth-google.spec.ts`. Hapus ke-20 file `playwright.<fitur>.config.ts` lainnya.
- [x] Pindahkan `tests/unit/release-docs.test.ts` ke `tests/ops/verify-release-docs.ts` (script Node mandiri dengan assertion setara yang keluar `0` saat valid dan `1` saat gagal).
- [x] Perbarui `scripts` di `package.json` sesuai Spec §4 dan perbarui `.github/workflows/ci.yml` (hapus instalasi Chromium ganda & filter `release_docs` di `checks`; jalankan `account-deletion` lalu `pnpm test:integration:ci` di `database`).
- [x] Verifikasi:
  - `pnpm lint`, `pnpm typecheck`, `pnpm worker:check` exit `0`
  - `pnpm test` (ukur kecepatan multi-core tanpa Chromium!), `pnpm test:storybook`, dan `pnpm ops:verify-docs` exit `0`
  - `pnpm test:e2e:build`, lalu jalankan `WORKPULSE_E2E_SKIP_BUILD=1` pada `pnpm test:e2e` (`smoke`), satu spec `core` (`app-frame.spec.ts`), dan `pnpm test:e2e:auth-google` — pastikan tidak ada `next build` ulang dan semua lulus
  - `pnpm test:integration:release` dan `pnpm test:pdf` lulus melalui `--project integration` dan `--project pdf`
- [x] Kembalikan screenshot lama bila ada yang tersentuh, tulis receipt `docs/verification/TS01-phase1-runners-ci.md`, lalu commit.

### Fase 2 — Pembersihan Anti-Pattern & Konsolidasi Unit Suite (`158 → ~42 File`)

- [x] Buat `tests/unit/helpers/fake-supabase.ts` dan `tests/unit/i18n.test.ts` (mengimpor kamus langsung dari `src/i18n/messages.ts`, memverifikasi kesamaan penuh himpunan key `en` vs `id`, kesamaan token placeholder `{...}` di setiap key, serta aturan copy kritis yang dipindah dari 4 file i18n/copy lama).
- [x] Lakukan penggabungan dan pemangkasan file di `tests/unit/` **persis mengikuti tabel §3.1** kelompok demi kelompok (Auth & Account → Activity/Project/Achievement → Storage/Evidence/Parsers → Dashboard/Timeline/AI → Import → CV & Export → Forms/UI/Motion/Nav/Marketing/Theme/Ops), sambil menjalankan `pnpm test` di setiap kelompok agar tidak ada test yang tertinggal tanpa sengaja.
- [x] Pastikan `tests/unit/` kini berisi **≤ 45 file**, tidak ada lagi `floating-tab-bar-css.test.ts`, `landing-css.test.ts`, atau `mobile-navigation-i18n.test.ts`, dan satu-satunya penggunaan `readFileSync` yang tersisa di `tests/unit/` hanyalah `theme.test.ts` (`tokens.css` & `globals.css` kontras/durasi/anti-gradient) dan `ops.test.ts` (`package.json`).
- [x] Jalankan `pnpm lint`, `pnpm typecheck`, `pnpm test` (ukur durasi dalam milidetik/detik!), `pnpm test:storybook`, dan `pnpm ops:verify-docs`.
- [x] Tulis receipt `docs/verification/TS01-phase2-unit-consolidation.md` (catat jumlah file & `it()` sebelum vs sesudah beserta rincian setiap selisih), lalu commit.

### Fase 3 — Unifikasi Harness E2E, `storageState`, `page.clock` & Gating Screenshot (`36 → ~27 File`)

- [x] Buat `tests/e2e/helpers/fixture.ts` dan `tests/e2e/helpers/workers.ts` (§3.2); hapus `helpers/{account-deletion,ai,export,import}-worker.ts` dan `helpers/release-fixture.ts`.
- [x] Perbarui `helpers/motion-loading.ts`, `motion-loading.spec.ts`, dan `release-a11y.spec.ts`:
  - Hapus duplikasi 4x loop `T30 pending and progress` & `T30 skeleton and reload` dari `release-a11y.spec.ts` (pertahankan pemeriksaan Axe pada state T30 di `motion-loading.spec.ts`).
  - Gunakan `page.clock` untuk memajukan timer UI lambat (`3s`, `8s`, `30s`, `4,5s`) sehingga tidak ada lagi tunggu pasif 35 detik × 4 viewport/tema.
  - Ganti seluruh penulisan screenshot disk di semua spec E2E dengan `writeVerificationShot` (default tidak menulis ke `docs/verification/`).
- [x] Gabungkan `evidence-api.spec.ts` + `evidence-ui.spec.ts` → `evidence.spec.ts`, serta padatkan `m2-manual-journey.spec.ts` + `m3-assisted-journey.spec.ts` + `m4-cv-journey.spec.ts` → `manual-journey.spec.ts` (pastikan penjaga non-AI dan test mismatch timezone `Pacific/Pago_Pago` vs `Pacific/Kiritimati` tetap ada dan lulus!).
- [x] Migrasikan spec fitur ke `helpers/fixture.ts` (`storageStateFor` untuk menghindari login UI berulang di luar spec auth) dan `helpers/workers.ts` (*in-process*, kecuali `runWorkerCliOnce` di `m5-pilot-journey.spec.ts`), serta pangkas pemanggilan `expectNoWcagViolations` statis yang duplikat dengan matriks 20-layar `release-a11y.spec.ts`.
- [x] Jalankan `pnpm test:e2e:build`, lalu jalankan seluruh project E2E dengan `WORKPULSE_E2E_SKIP_BUILD=1`:
  - `pnpm test:e2e`
  - `pnpm test:e2e:core`
  - `pnpm test:e2e:assisted`
  - `pnpm test:e2e:cv`
  - `pnpm test:e2e:account`
  - `pnpm test:e2e:release`
  - `pnpm test:e2e:auth-google`
- [x] Verifikasi `git status --short` tidak menyentuh satu pun file di `docs/verification/*-screenshots/`, dan `pnpm ops:check` keluar `0`.
- [x] Tulis receipt `docs/verification/TS01-phase3-e2e-slimming.md` (catat durasi per project dan perbandingan terhadap baseline), lalu commit.

### Fase 4 — Harness Integration Bersama, Batch SQL & Pemangkasan Overlap pgTAP (`35 → ~24 File`)

- [x] Buat `tests/integration/support/harness.ts` (§3.3) dengan `rowsLeft` dan `sentinelHits` berbasis satu query `UNION ALL` SQL, helper reuse akun `beforeAll`, serta `teardownHarness` yang aman terhadap FK & Storage. Hapus `account-deletion-support.ts`, `cv-export-support.ts`, dan `ai-usage-support.ts`.
- [x] Gabungkan file integration yang terpecah sesuai §3.3 (`evidence-*.test.ts` → `evidence.test.ts`; `import-staging` + `import-renderer-real` → `import-staging.test.ts`; `cv-export*` → `cv-export.test.ts`; `m2` + `m3` + `m4` → `cross-domain.test.ts`).
- [x] Refaktor suite integration domain untuk memakai `support/harness.ts`, me-reuse akun `beforeAll` pada test non-destruktif, dan memangkas skenario murni constraint SQL tunggal / RLS 2-akun dasar yang sudah diuji oleh `supabase/tests/database/*.test.sql` dan `release-ownership.test.ts`. **Jangan menyentuh `release-ownership.test.ts` atau `release-restore.test.ts`** selain memperbarui import helper bila diperlukan tanpa mengubah satu pun logika katalognya.
- [x] Perbarui daftar file di script `test:integration:ci` pada `package.json` dan `.github/workflows/ci.yml` bila ada nama file yang berubah.
- [x] Jalankan seluruh `pnpm test:integration` (termasuk suite ber-ClamAV dan ber-Gotenberg), `pnpm test:pdf`, `pnpm db:test`, dan `pnpm ops:check` (wajib semua `0`).
- [x] Tulis receipt `docs/verification/TS01-phase4-integration-slimming.md` (catat pengurangan jumlah pembuatan akun GoTrue, panggilan `psql`, jumlah baris, dan durasi total), lalu commit.

### Fase 5 — Regresi Penuh, Benchmark Akhir & Sinkronisasi Dokumentasi

- [ ] Jalankan regresi lengkap dari awal sampai akhir dan ukur waktu dinding masing-masing:
  - `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:storybook`, `pnpm ops:verify-docs`, `pnpm worker:check`, `pnpm build`
  - `pnpm db:lint`, `pnpm db:test`
  - `pnpm test:integration` dan `pnpm test:pdf`
  - `pnpm test:e2e:build` diikuti seluruh project E2E (`smoke`, `core`, `assisted`, `cv`, `account`, `release`) + `pnpm test:e2e:auth-google`
  - `pnpm test:perf` (dijalankan sendirian, output diarahkan ke `WORKPULSE_PERF_OUT` sementara agar tidak mengotori repo, pastikan semua p95 tetap jauh di bawah batas PRD)
  - `pnpm ops:check` (wajib exit `0`, semua hitungan `0`)
- [ ] Verifikasi `git diff origin/main -- src/ workers/ supabase/ tests/pdf/ tests/perf/ tests/live/` tetap **kosong** (`0` perubahan).
- [ ] Perbarui tabel *Quality gates* dan petunjuk menjalankan test di `README.md`, serta bagian *Verifikasi* di `AGENTS.md` dan `docs/AGENTS.md` (pastikan `AGENTS.md` dan `docs/AGENTS.md` identik byte-for-byte!). Jalankan ulang `pnpm ops:verify-docs` untuk memastikan tidak ada referensi script basi di runbook bila ada yang terkait.
- [ ] Tulis receipt `docs/verification/TS01-phase5-full-regression.md` berisi tabel perbandingan kuantitatif lengkap **Baseline Fase 0 vs Hasil Akhir Fase 5** (file, baris, jumlah script, waktu `pnpm test`, waktu `integration`, waktu `e2e:release`, waktu total). Commit.
- [ ] **STOP: Minta Gate Review read-only (§9). Jangan menulis Fase 6 atau mengklaim `TS01` DONE sebelum Gate Review lulus.**

### Fase 6 — Draft Decision & Ringkasan Verifikasi (Setelah Gate Review PASS)

- [ ] Cek nomor decision terakhir di `docs/decisions/` (perkiraan `0045-ts01-test-suite-slimming.md`), tulis kontrak pembagian invariant 4-lapisan (§2 Spec), konsolidasi runner Vitest/Playwright, pemisahan Storybook & `ops:verify-docs`, serta hasil penghematan aktual.
- [ ] Tulis ringkasan bukti acceptance di `docs/verification/TS01-test-suite-slimming.md` (tanpa mengedit bagian otoritatif `docs/IMPLEMENTATION_STATUS.md` kecuali diminta pemilik produk/reviewer).
- [ ] Commit dokumen closeout.

---

## 6. Fixture & Kebersihan Stack Lokal

- Seluruh akun test yang dibuat selama `test:integration` dan `test:e2e:*` memakai domain `@workpulse.test` dengan prefix jelas dan dibersihkan pada `afterAll` / `finally`.
- Sebelum menulis receipt Fase 3, 4, dan 5, periksa:
  1. `pnpm ops:check` menghasilkan exit `0` dan semua 8 hitungan bernilai `0`.
  2. Tidak ada file untracked atau modified di `docs/verification/*-screenshots/` atau `docs/verification/T25-aria/`.

---

## 7. Ringkasan Command Baru

```powershell
# Gate cepat harian (tanpa Docker / tanpa browser, < 5 detik untuk unit)
pnpm lint
pnpm typecheck
pnpm test
pnpm worker:check
pnpm build

# UI stories & dokumen rilis
pnpm test:storybook
pnpm ops:verify-docs

# Database SQL & Integration (butuh stack Supabase lokal + ClamAV/Gotenberg untuk suite terkait)
pnpm db:lint
pnpm db:test
pnpm test:integration
pnpm test:integration:ci
pnpm test:integration:release
pnpm test:pdf

# Browser E2E (build sekali, lalu jalankan project yang diinginkan)
pnpm test:e2e:build
$env:WORKPULSE_E2E_SKIP_BUILD = "1"
pnpm test:e2e
pnpm test:e2e:core
pnpm test:e2e:assisted
pnpm test:e2e:cv
pnpm test:e2e:account
pnpm test:e2e:release
pnpm test:e2e:auth-google
```

---

## 8. Stop Conditions

Berhenti seketika dan laporkan ke pemilik produk (jangan berimprovisasi) apabila:

1. Ditemukan test yang gagal karena **bug pada kode produk** (`src/`, `workers/`, `supabase/migrations/`), bukan karena perubahan wiring runner/helper `TS01`. Catat `file:baris` kegagalannya; **jangan mengubah kode produk**.
2. Sesi/worktree lain sedang merestart atau mengubah konfigurasi Auth stack Supabase lokal sehingga menyebabkan kegagalan acak pada suite database/E2E.
3. Muncul godaan untuk melakukan `pnpm db:reset`, mengubah file `.test.sql` pgTAP, melemahkan assertion `release-ownership.test.ts`, menambah `retries` Playwright, atau memberi `test.skip` agar suite hijau.
4. `page.clock` menyebabkan deadlock/timeout dengan Next.js App Router RSC streaming pada salah satu skenario `motion-loading` setelah 2 kali percobaan penyesuaian — laporkan skenario spesifiknya sebelum memilih fallback.
5. `pnpm ops:check` melaporkan angka non-nol yang berasal dari kebocoran teardown baru dan tidak selesai setelah perbaikan harness.

---

## 9. Gate Review Checklist (Read-Only)

Reviewer memeriksa di checkout/worktree bersih setelah Fase 5 tanpa mengedit file:

- [ ] Receipt `TS01-phase0` sampai `TS01-phase5` lengkap dengan angka test dan durasi nyata (bukan estimasi).
- [ ] `git diff origin/main -- src/ workers/ supabase/ tests/pdf/ tests/perf/ tests/live/` menghasilkan **0 baris**.
- [ ] `AGENTS.md` dan `docs/AGENTS.md` identik (`git diff --no-index AGENTS.md docs/AGENTS.md`).
- [ ] Hanya ada maksimal 4 file config runner (+ `vitest.shims.d.ts`) di root; tidak ada `next.CMD`, path backslash Windows, atau port `127.0.0.1:30xx` hardcoded di `tests/e2e/`.
- [ ] Audit selisih test unit (Fase 2), E2E (Fase 3), dan integration (Fase 4): pastikan tidak ada invariant keamanan/domain di luar daftar pemangkasan §3 yang ikut terhapus (khususnya: penjaga non-AI manual journey, mismatch timezone `Pago_Pago`/`Kiritimati`, race multi-koneksi CV/import/achievement/quota, sentinel redaction di error & log, serta `release-ownership.test.ts`).
- [ ] Jalankan ulang mandiri: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:storybook`, `pnpm ops:verify-docs`, `pnpm db:test`, `pnpm test:integration:release`, `pnpm test:e2e:release`, dan `pnpm ops:check`.
- [ ] Pastikan `git status --short` tetap bersih setelah `pnpm test:e2e:release` selesai.
- [ ] Berikan temuan P0–P3 dan verdict (`PASS` bila tanpa P0–P2).

---

## 10. Fokus Review (Risiko Invariant Tersembunyi)

1. **Penghapusan tidak sengaja atas test *concurrency race* di Integration:** pgTAP berjalan dalam satu koneksi/transaksi SQL sehingga **tidak bisa** menguji *deadlock* atau *race condition* `Promise.allSettled` dua koneksi paralel (mis. dua `select_cv_source` bersamaan, `request_cv_export` vs `delete_achievement`, dua `commit_import_batch` paralel, atau reservasi kuota evidence paralel). Semua test `Promise.all` / `Promise.allSettled` di `tests/integration/` **wajib tetap ada**.
2. **Kebocoran env worker ke server web E2E:** Pastikan `buildCleanWebEnv` membuang seluruh prefix `WORKPULSE_{AI,OPENAI,DOCX,GOTENBERG,PDF}_*` pada semua project di `playwright.config.ts` sehingga aplikasi web terbukti berjalan murni lewat antrean database, bukan memanggil adapter worker di proses web.
3. **Polusi state dari reuse akun `beforeAll`:** Pastikan akun bersama tidak dipakai lintas test yang menguji kuota akumulatif (50 MiB evidence, limit harian/bulanan unit AI, atau `complete_onboarding` satu kali).
4. **Skenario jalur manual tanpa AI (`AGENTS.md` invariant utama):** Pastikan `manual-journey.spec.ts` tetap membuktikan pengguna dapat menyelesaikan alur kerja karier secara utuh ketika provider AI `unavailable`.
5. **Kebenaran batch SQL `rowsLeft` & `sentinelHits`:** Pastikan query gabungan `UNION ALL` di `tests/integration/support/harness.ts` tetap membaca daftar tabel secara dinamis dari `information_schema.columns` (bukan daftar tabel hardcoded), sehingga tabel baru di masa depan (seperti `mcp_grants` pada `T34`) otomatis ikut terperiksa saat purge akun!
