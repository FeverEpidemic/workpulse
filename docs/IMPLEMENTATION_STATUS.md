# WorkPulse Implementation Status

## T34 WorkPulse sebagai remote MCP server: TODO, 6 November 2026

Status T34: **TODO**. Permintaan terarah pengguna, di luar PRD v0.1: claude.ai dan ChatGPT bisa membaca data karier dan menambah Activity atau draft Achievement lewat OAuth, di balik flag dan hanya untuk akun pilot. Eksekutor Claude Sonnet 5.5, gate review Claude Opus. [Spec](superpowers/specs/2026-11-06-mcp-server-design.md), [rencana](verification/T34-implementation-plan.md). Fase 1 adalah spike dengan client asli yang menunggu keputusan pemilik produk sebelum kode produk ditulis.

## T33 Multi-select di daftar CV: DONE lokal, 6 November 2026

Status T33: **DONE** (acceptance lokal). Di S13 `/cv`, setiap record di "Available to add" punya checkbox. Satu tombol per section ("Add N to CV") menambahkan record yang dicentang dalam urutan daftar. Tombol Add per baris dihapus, dan tidak ada yang masuk CV sebelum tombol ditekan. Tautan *Add to CV* membuka record Suggested dalam keadaan tercentang dan terfokus, tanpa menulis apa pun. Bila satu record gagal, proses berhenti: yang sudah masuk tetap masuk, sisanya tetap tercentang, pesan menyebut jumlahnya ("1 of 3 added", juga "0 of 3"), dan daftar dimuat ulang.

- Pelaksana: Claude Sonnet 5.5 untuk Fase 0-4 dan remediasi 3b. Gate review: Claude Opus 5.5.
  - Gate pertama pada `1380bf9` menemukan satu P1 dan satu P2:
    - RV1: batch buntu bila record pertama sudah hilang.
    - RV2: induk yang ikut masuk muncul tercentang lagi setelah dihapus.
  - Keduanya diperbaiki di `eca526b`. Gate ulang pada `d8831ca` **LULUS** tanpa P0-P2.
- Dependensi: T19, T20, T32 **DONE**. T33 adalah permintaan terarah pengguna (5 November 2026). Tugas ini tidak ada di `IMPLEMENTATION_PLAN.md` §5. Bentuk daftar checkbox dipilih pengguna.
- Scope:
  - Dalam scope: baris daftar, tombol per section, state seleksi, runner berurutan, copy en/id, CSS daftar, migrasi test, dan lock ulang aria S13.
  - Di luar scope: "Pilih semua", pencarian, tombol sticky, RPC batch, undo batch.
- File:
  - Kode: `src/features/cv/{cv-builder-state,cv-builder,cv-section}.ts(x)`, `src/app/globals.css` (`.cv-pool-*`), `src/i18n/messages.ts` (kunci `cv.action.add` dan `cv.aria.add` dihapus).
  - Test unit: `cv-builder-state`, `cv-builder-ui`.
  - E2E: `cv-builder` (7 test baru), `cv-export`, `cv-freshness`, `m4-cv-journey`, `m5-pilot-journey`, `release-keyboard`.
  - Aria: `docs/verification/T25-aria/s13-cv.aria.yml`.
- Keputusan: [decision 0044](decisions/0044-t33-cv-multi-select.md), yang menggantikan sebagian decision 0025 #6:
  - Bulk-add diizinkan bila tiap record dicentang sendiri.
  - Tetap tanpa *Add all* dan tanpa auto-selection.
  - RPC `select_cv_source` lama dipanggil berurutan, dengan revision dirantai dari jawaban server.
  - Tanpa migration (parity tetap 38/38), tanpa RPC baru, tanpa dependency, dan tanpa perubahan `actions.ts`.
- Checks reviewer di worktree segar pada `d8831ca`:
  - Lint, typecheck, `git diff --check`: exit 0.
  - Unit 163 file / 1577 test. E2E `cv`: 15 lulus.
  - E2E `release`: 77 lulus, 2 gagal di landing, 1 skip.
    - `landing.spec.ts:308` juga gagal di base `e3e522a`.
    - `landing-motion.spec.ts:39` lulus 3 dari 3 saat diulang.
  - Run release pelaksana (receipt 3b): 79 lulus. `cv-freshness` 11 (receipt 3b). `cv-export` 12, `m4` 1, `m5` 1 (receipt Fase 3).
- Belum dijalankan:
  - Safari, Firefox, perangkat nyata, staging, production.
  - Tampilan bahasa Indonesia daftar ini (hanya unit). Lebar 768 px secara khusus. Screen reader nyata.
  - Reviewer tidak mengulang `cv-freshness`, `cv-export`, `m4`, dan `m5`.
- Risiko dan follow-up (P3):
  - N1: `landing.spec.ts:308` flaky, milik area landing. Tautan email di 360 px mungkin sedikit di bawah 44 px.
  - N2: selama refresh setelah jawaban stale, tombol tambah masih bisa diklik dan memicu konflik lagi. Data tidak rusak.
  - Satu run release pertama macet sekitar dua jam di `release-a11y` 1440 dark saat dua sesi memakai DB lokal yang sama. Penyebabnya tidak diselidiki.

Berikutnya: review dan merge PR T33 ke `main`.

[Rencana](verification/T33-implementation-plan.md), [bukti](verification/T33-cv-multi-select.md), [gate review dan gate ulang](verification/T33-review-remediation-plan.md), receipt [Fase 0](verification/T33-phase0-baseline.md) sampai [3](verification/T33-phase3-e2e-regression.md) dan [3b](verification/T33-phase3b-remediation.md).

## Landing: fade dua arah saat scroll, 3 November 2026

Permintaan terarah pengguna, lanjutan T32. Item landing, termasuk hero, memudar saat keluar lewat tepi viewport dan muncul lagi saat kembali. Keputusan: [decision 0043](decisions/0043-landing-two-way-fade.md), tanpa migration dan dependency. Checks: lint dan typecheck exit 0; unit 164 file / 1569 test; E2E `landing-motion.spec.ts` 19 lulus dan 1 skip (rekaman video), `landing.spec.ts` 24 lulus di production build; cek browser di 1440 dan 375 piksel. Belum dijalankan: `test:e2e:release` lengkap, Safari, Firefox, perangkat nyata.

## T32 Landing page dan halaman legal: DONE lokal, 1 November 2026

Status T32: **DONE** (acceptance lokal). Tamu di `/` mendapat landing page, sedangkan akun login tetap dialihkan ke dashboard atau onboarding. Isinya: hero dengan cerita Activity jadi Achievement yang diputar sekali, panel demo bertab (Activity, Achievement, CV) dengan lima titik langkah, import CV lama, kendali atas data, catatan dari pembuat, dan CTA "Daftar pilot gratis" ke `/sign-in?mode=create-account`. Contoh UI dirender dari komponen app dengan data fiktif berlabel "Contoh" dan `inert`. Kunjungan pertama memakai bahasa browser (`id` untuk Indonesia, selain itu `en`), dan ada toggle ID/EN. `/privacy` dan `/terms` menampilkan draf legal en/id dengan isian kosong yang disorot, label draf, dan `noindex`.

- Pelaksana Fase 0-6 dan gate review: Claude Opus 5.5, atas permintaan pengguna; independensi review terbatas. Gate pada `4b747fb`: satu P2 (RV1, toggle bahasa di halaman legal tidak berfungsi untuk akun login) diperbaiki di `3f1b665`. Review ulang **PASS** tanpa P0-P2, dengan P3 F1, F3, F4, F8.
- Dependensi: T03, T27, T30 **DONE**. T32 adalah permintaan terarah pengguna (brief 20 Oktober 2026, referensi parloa.com, interview animasi), tidak ada di `IMPLEMENTATION_PLAN.md` §5. Mockup disetujui 28 Oktober 2026, copy deck dan terjemahan legal disetujui 29 Oktober 2026.
- Scope: route `/` untuk tamu, fallback `Accept-Language`, `mode=create-account` dan link legal di form daftar, landing (UI, motion MOTION 3 khusus landing), `/privacy` dan `/terms`, dua token permukaan hangat, copy en/id. Di luar scope: video, FAQ, testimoni, isian legal kosong, forwarding email, analytics, deploy.
- File: `src/app/{page,privacy/page,terms/page}.tsx`, `src/app/sign-in/page.tsx`, `src/features/marketing/*`, `src/features/legal/*`, `src/features/auth/sign-in-client.tsx`, `src/features/activity/activity-list.tsx` (`ActivityListRow` dipecah, markup app sama), `src/domain/routes/root-destination.ts`, `src/domain/auth/route-state.ts`, `src/i18n/{accept-language,messages}.ts`, `src/server/auth/context.ts`, `src/styles/tokens.css`, `src/app/globals.css`; test unit baru, `tests/e2e/landing.spec.ts` dan `landing-motion.spec.ts` (masuk `test:e2e:release`), `smoke.spec.ts` diperbarui; `docs/legal/*-en-draft.md`, `docs/marketing/landing-copy-v1.md`, `Design.md` dan `docs/Design.md` §16.4, §17.5.
- Keputusan: [decision 0042](decisions/0042-t32-landing-legal.md). Tanpa migration (parity tetap 38), tanpa dependency, tanpa script npm baru.
- Checks (setelah remediasi, checkout utama `ee7e28f`): lint, typecheck, build exit 0; unit 163 file / 1562 test; E2E `release` 79 lulus dan 1 skip (rekaman video), `auth` 1; `git diff --check` bersih. Fase 5 dan gate: `ui` 1, `m2` 1. Axe WCAG 2.2 AA nol temuan di 24 kombinasi (3 halaman × 360/1440 × light/dark × en/id).
- Belum dijalankan: Safari, Firefox, perangkat nyata, staging, production; axe untuk header akun login di halaman legal (F8); worktree bersih terpisah (checks diulang di checkout utama).
- Risiko dan follow-up (P3): F1 akun yang sedang dihapus melihat landing di `/`, bukan notice di `/sign-in`; F3 tombol putar ulang muncul setelah hydration (hero sedikit bergeser); F4 dua test flaky (`landing.spec.ts` layout 360, `motion-loading.spec.ts:61` T30); `Accept-Language` juga menentukan bahasa akun provisional (decision 0042 #2). Docker Desktop mati dua kali selama T32.

Berikutnya: review dan merge PR #40. Pemilik produk mengisi isian legal, menyiapkan forwarding `halo@myworkpulse.my.id`, dan meminta review hukum sebelum `LEGAL_DRAFT` dimatikan.

[Rencana](verification/T32-implementation-plan.md), [bukti](verification/T32-landing-legal.md), [gate review](verification/T32-review-remediation-plan.md), [remediasi](verification/T32-review-remediation.md), receipt [Fase 0](verification/T32-phase0-baseline.md) sampai [5](verification/T32-phase5-e2e-regression.md).

## T31 Tab bar mobile mengambang: DONE lokal, 27 Oktober 2026

Status T31: **DONE** (acceptance lokal). Di ≤ 880 px tab bar menjadi kapsul solid yang mengambang 8 px dari kiri, kanan, dan bawah (ditambah safe area), maksimal 480 px di tablet, dengan border 1 px, radius `--radius-lg`, satu `--shadow-md`, dan tanpa blur. Saat scroll ke bawah kapsul menyempit ke 268 px (lima target 44 px, jarak 8 px) bersamaan dengan tinggi 64 → 52 px, 180 ms `--ease-out`. Tap di samping kapsul sampai ke konten. Reduced motion mengganti state tanpa transisi.

- Pelaksana Fase 0-3: Claude Sonnet 5.5. Gate review Claude Opus 5.5 pada `8d1565f`: **PASS** tanpa P0-P2, empat P3. Fase 4 dan closeout oleh Claude Opus 5.5.
- Dependensi: T27 dan T30 **DONE**. T31 adalah permintaan terarah pengguna (interview 26 Oktober 2026), tidak ada di `IMPLEMENTATION_PLAN.md` §5.
- Penyimpangan: gutter 8 px, bukan 12 px dari plan. Fase 0 mengukur label tebal "Dashboard" 64,5 px melawan isi tab 63,2 px pada kapsul 336 px, berhenti di stop condition, dan pengguna memilih 8 px pada 26 Oktober 2026.
- Scope: CSS tab bar mobile, ruang bawah konten, posisi toast. Di luar scope: + sebagai tombol terpisah, header mengambang, blur, perubahan `useScrollChrome`.
- File: `src/app/globals.css`, `tests/unit/floating-tab-bar-css.test.ts` (baru), `tests/e2e/mobile-tab-bar.spec.ts` (screenshot pindah ke `docs/verification/T31-screenshots/`, satu test 768 px baru), `Design.md` dan `docs/Design.md` §4.3. Tanpa perubahan TSX atau copy.
- Keputusan: [decision 0041](decisions/0041-t31-floating-tab-bar.md), mengganti posisi full-width dari decision 0035 #7. Tanpa migration (parity tetap 38), tanpa dependency, tanpa script npm baru.
- Checks: lint, typecheck, build exit 0; unit 154 file / 1446 test; E2E `release` 43 (receipt dan run ulang reviewer), `ui` 1, `activity` 1, `m2` 1 (receipt Fase 3).
- Belum dijalankan: perangkat sentuh nyata (safe area), Safari, Firefox, staging, production. Fase 4 hanya dokumen; test tidak diulang setelahnya.
- Remediation P3 (27 Oktober 2026, pilihan pengguna): G1 list expanded tanpa padding samping, ruang label Dashboard tebal 0,3 → 1,9 px; G2 E2E tap di kapsul memeriksa lebar 344 px; G3 border `--color-border-strong` di dark mode. Setelahnya unit 154 file / 1448 test, `release` 43 lulus. Masih terbuka: G4 safe area di perangkat nyata.

Berikutnya: review dan merge PR T31, lalu cek kapsul di iPhone nyata (safe area dan gestur).

[Rencana](verification/T31-implementation-plan.md), [bukti](verification/T31-floating-tab-bar.md), [gate review](verification/T31-gate-review.md), receipt [Fase 0](verification/T31-phase0-baseline.md) sampai [3](verification/T31-phase3-regression.md).

## Smoke hosted lewat browser: 26 Oktober 2026

Pengujian terarah pengguna pada `myworkpulse.my.id`: import DOCX `rules` sampai commit satu experience TEST lulus (nol job AI); export saved revision 10 sampai download PDF dua halaman A4 lulus, enam anchor teks cocok dan kedua halaman diperiksa; evidence bersih sampai Ready/download dengan hash identik lulus; kontrol EICAR dalam DOCX ditolak dan objeknya dibersihkan (receipt database read-only). Varian PDF dengan signature EICAR setelah `%%EOF` justru dinilai clean dan memerlukan investigasi; engine/config scanner belum diperiksa. Pengguna mengizinkan akun saat ini dan pencabutan consent AI; consent kini mati, satu experience dan satu activity TEST dibiarkan untuk inspeksi, master CV tidak diedit. Tes hapus akun dilewati sesuai instruksi. Backup, p95, konfigurasi Auth, dan tag image belum diverifikasi. Bukan penutupan authoritative blocker/gate. [Receipt dan batas bukti](verification/hosted-browser-smoke-2026-10-26.md).

## T30 Animasi dan loading: DONE lokal, 23 Oktober 2026

Status T30: **DONE** (acceptance lokal). Tombol yang ditekan mengecil singkat, tombol yang menunggu server menampilkan spinner dengan label dan lebar tetap dan tidak bisa dikirim dua kali. Skeleton berdenyut tanpa gradient, setiap halaman loading menampilkan teks, dan setelah 8 detik muncul catatan dengan tombol muat ulang. Link sidebar dan tab bar yang diklik menampilkan pending sampai halaman tampil. Job AI, import, dan export memakai `ProgressStatus` (tahap, lama menunggu, catatan bila lambat, tanpa persentase). Modal, sheet, backdrop, dan toast punya transisi masuk/keluar; aktivitas baru dari Quick log diberi highlight sekali; konten halaman masuk singkat hanya pada navigasi di dalam app. Reduced motion mengganti spinner dengan ikon statis dan tetap menampilkan teks status.

- Pelaksana Fase 0-5: ChatGPT Sol 6.1 (reasoning medium). Gate review Claude (Opus 5.5) pada `a60fa0f`: satu P2 (RV1, konten berkedip karena animasi masuk diputar ulang setelah hydration pada pemuatan dokumen penuh) dan empat P3. RV1 diperbaiki Claude di Fase 5b (`05131da`) atas permintaan pengguna, lalu gate **PASS** tanpa P0-P2; independensi terbatas untuk RV1.
- Dependensi: T04, T07, T27 **DONE**. T30 adalah permintaan terarah pengguna (interview 21 Oktober 2026), tidak ada di `IMPLEMENTATION_PLAN.md` §5. Perubahan kontrak plan §2.2.7/§8 (fallback lifecycle untuk pending navigasi) disetujui pengguna 22 Oktober dan dikonfirmasi 23 Oktober 2026.
- Scope: token motion dan easing, `Button`/`SubmitButton` pending, `Skeleton`, `SlowLoadingNotice` di sembilan `loading.tsx`, store pending navigasi per workspace frame, `ProgressStatus` di panel AI, export CV, dan status import, transisi `Dialog`/sheet/toast, `JustAddedHighlight`, `src/app/(workspace)/template.tsx`, copy en/id, Design.md §28-§29. Di luar scope: `error.tsx` per route, persentase atau ETA job, library animasi.
- File: `src/styles/tokens.css`, `src/app/globals.css`, `src/app/(workspace)/template.tsx`, sembilan `loading.tsx`, `src/components/ui/{button,dialog,toast,skeleton stories,loading-indicator,progress-status,progress-status-view,slow-loading-notice,just-added-highlight}.tsx`, `src/components/layout/{navigation-loading,navigation-loading-store,pending-link-content,application-frame,mobile-chrome,mobile-tab-bar,workspace-navigation}.tsx`, `src/components/forms/submit-button.tsx`, `src/features/{ai/activity-analysis-panel,cv/cv-export-page,import/import-start,import/import-review,profile/ai-consent-card,activity/activity-list,dashboard/dashboard-view}.tsx`, `src/i18n/messages.ts`, test unit baru dan `tests/e2e/motion-loading.spec.ts` (masuk ke `test:e2e:release`), `Design.md` dan `docs/Design.md`.
- Keputusan: [decision 0040](decisions/0040-t30-motion-loading.md). Plan memperkirakan 0039, tetapi 0038 dan 0039 dipakai T28 dan T29 di `main`. Tanpa migration (parity tetap 38), tanpa dependency baru, tanpa script npm baru.
- Merge `origin/main` (T28, T29) ke branch T30 di `cfeff32`: satu konflik di `dialog.tsx` (`onCancel` T30 vs `dismissible` T29) digabung sehingga `dismissible={false}` tetap mencegah Escape; satu test T28 yang mengharapkan label pending berganti diubah ke pola T30 (`83b235f`).
- Checks setelah merge: lint, typecheck, build exit 0; unit 153 file lulus; E2E `release` 42 (termasuk 13 test `motion-loading` dan 8 state T30 di `release-a11y`), `import` 18, `auth-google` 17, `ui` 1. Sebelum merge: gate reviewer unit 149/1347, `release` 42/42; receipt Fase 5 `activity` 1, `dashboard` 1, `ai-review` 11, `cv-export` 12 (renderer nyata), `m2` 1, `m5` 1, `build-storybook` dan `worker:check` lulus.
- Belum dijalankan: Safari, Firefox, perangkat iOS fisik, staging, production; setelah merge tidak diulang `activity`, `dashboard`, `ai-review`, `cv-export`, `m2`, `m5`, `build-storybook` (lulus di receipt Fase 5 sebelum merge; T28/T29 tidak menyentuh area itu).
- Risiko dan follow-up (P3): N1 Escape memanggil `onOpenChange(false)` dua kali; N2 `[data-ui-button]` menambah padding 4 px per sisi sehingga `Button` berbeda lebar dengan link bergaya tombol; `error.tsx` per route; ambang lambat 30/45/60 detik masih hipotesis.

Berikutnya: review dan merge PR T30, lalu cek animasi dan loading di iPhone/Safari nyata. N1, N2, dan `error.tsx` dapat digabung menjadi satu follow-up kecil.

[Desain](verification/T30-motion-loading-design.md), [rencana](verification/T30-implementation-plan.md), [bukti](verification/T30-motion-loading.md), [gate review](verification/T30-review-remediation-plan.md), receipt [Fase 0](verification/T30-phase0-baseline.md) sampai [5](verification/T30-phase5-e2e-regression.md) dan [5b](verification/T30-phase5b-remediation.md).

## T29 remediation P3: DONE lokal, 22 Oktober 2026

Status remediation: **DONE** (acceptance lokal). Menutup temuan gate T29 N1, N2, N3, dan N6. RV1: callback mengenali login Google dari `amr` `oauth` tanpa jendela waktu (`hasOAuthMethod`), sehingga cek `deleting_at` dan cookie return tidak terlewat saat jam meleset; bukti hapus akun tetap `oauth` ≤ 5 menit (`hasRecentOAuthProof`, service tidak berubah). RV2: bila reautentikasi S12 berakhir di akun Google lain, callback mengarah ke `/settings/profile?reauth=switched` dan S12 menampilkan notice `role="status"` berisi email session, tanpa membuka dialog atau menghapus data. RV3: `test:e2e:auth-google` gagal di `beforeAll` dengan pesan terarah bila provider Google lokal mati. RV4: koreksi catatan `client_id` di receipt T29 Fase 0.

- Pelaksana Fase 0-4: ChatGPT Sol 6.1 (reasoning medium). Gate review Claude (Opus 5.5) di worktree bersih pada `0a84bf1`: **PASS**, tanpa P0-P2, P3 R1-R6.
- Dependensi: T29 **DONE** dan di `main` (PR #35, `0910fd8`).
- File: `src/server/auth/oauth-session.ts`, `src/app/auth/confirm/route.ts`, `src/app/(workspace)/settings/profile/page.tsx`, `src/features/profile/profile-workspace.tsx`, `src/features/account/delete-account-card.tsx`, copy en/id `account.delete.googleSwitched`, test unit dan `tests/e2e/auth-google.spec.ts` (17 test). Tanpa migration (parity 38), tanpa dependency baru. Pembaruan di decision 0039.
- Perbaikan dokumen di closeout: merge `e5dd277` di `main` menghapus entry T28 dari file ini dan kalimat T28 dari `AGENTS.md`; keduanya dipulihkan persis dari ujung branch T28, dan `docs/AGENTS.md` kembali identik (gate R3).
- Checks reviewer: lint, typecheck, build, worker check exit 0; unit 139/1354; E2E `auth-google` 16/17 lalu 17/17 dua kali (R1 flaky, test tidak teridentifikasi), `auth` 1, `account-deletion` 7, `release` 21; integration `account-deletion` 15/15; `git diff --check` bersih.
- Belum dijalankan: smoke staging dengan Google nyata (N5); `test:e2e:m5`, `ui` (jalur tidak berubah); NVDA, WebKit.
- Risiko dan follow-up: R1 flaky `auth-google`; R2 environment proses pelaksana sempat membawa `SUPABASE_URL` hosted (ditolak karena kunci lokal; perlu penjaga URL lokal di helper E2E); R4 komentar `hasOAuthMethod`; R5 test `switched` mengubah locale fixture bersama tanpa `finally`.

Berikutnya: merge PR remediation. Smoke staging T29 dijalankan pemilik produk 25 Oktober 2026 (lihat entry T29). R1, R2, R4, R5 dapat digabung menjadi satu follow-up kecil.

[Plan](verification/T29-p3-remediation-plan.md), [gate review](verification/T29-p3-gate-review.md), receipt [Fase 0](verification/T29-p3-phase0-baseline.md) sampai [4](verification/T29-p3-phase4-regression.md).

## T29 Masuk dengan Google: DONE lokal, 22 Oktober 2026

Status T29: **DONE** (acceptance lokal). S01 punya tombol **Continue with Google** di balik flag server `WORKPULSE_AUTH_GOOGLE_ENABLED` (default mati). Tombol memulai PKCE lewat Supabase Auth, dan callback `/auth/confirm` yang ada menyelesaikannya. Pengguna baru melewati onboarding yang sama, dengan nama Google sebagai isian awal yang tetap disimpan oleh pengguna. Akun yang sedang dihapus ditolak di callback. Akun yang hanya punya identitas Google menghapus akun di S12 dengan login Google ulang ≤ 5 menit ditambah konfirmasi email; akun ber-password tetap memakai password.

- Pelaksana Fase 0-6 dan gate review: Claude (Opus 5.5), atas permintaan pengguna; independensi review terbatas. Gate pada `363293f`, diulang di worktree bersih: **PASS**, tanpa P0-P2, P3 N1-N8.
- Dependensi: T03, T23, T25 **DONE**; Gate M5 **PASSED**. T29 adalah permintaan terarah pengguna, tidak ada di `IMPLEMENTATION_PLAN.md` §5. Keputusan produk §2.2 butir 6 (automatic linking Supabase), 7 (reautentikasi Google untuk hapus akun), dan 9 (nama Google sebagai isian awal) disetujui pengguna 21 Oktober 2026.
- Scope: S01 (tombol, pemisah, notice `oauthFailed`), callback `/auth/confirm` (cabang OAuth, cookie `wp-oauth-return` dan `wp-reauth` terikat `user.id`), onboarding manual (isian nama), S12 (dialog hapus versi Google), service hapus akun (metode `google`, kode `REAUTH_REQUIRED`). Di luar scope: provider lain, *Connected accounts*, foto profil, nama Google di onboarding lewat import.
- File: `src/server/auth/{oauth-session,adapter,actions,recovery-session}.ts`, `src/server/supabase/config.ts`, `src/app/auth/confirm/route.ts`, `src/app/sign-in/page.tsx`, `src/app/(workspace)/settings/profile/page.tsx`, `src/features/auth/sign-in-client.tsx`, `src/features/profile/{onboarding-form,profile-workspace}.tsx`, `src/features/account/*`, `src/domain/account/deletion.ts`, copy en/id, CSS; `supabase/config.toml` (`[auth.external.google]`, credential dari env), `.env.example`, baris variabel di runbook T25; suite baru `pnpm test:e2e:auth-google` (config port 3016, flag menyala).
- Keputusan: [decision 0039](decisions/0039-t29-google-oauth.md) membuka batas OAuth decision 0003 untuk Google saja. Plan menulis 0038, tetapi nomor itu dipakai draft decision T28; dicek ulang saat merge. Tanpa migration (parity tetap 38), tanpa dependency baru, tanpa logo merek.
- Checks (gate review, worktree bersih `363293f`): lint, typecheck, build, worker check exit 0; unit 139/1322; E2E `auth-google` 13, `auth` 1, `account-deletion` 7; integration `account-deletion` 15/15; `git diff --check` bersih. Receipt Fase 5: E2E `ui` 1, `release` 21, `m5` 1 dengan flag mati dan menyala.
- Smoke staging dengan Google nyata, 25 Oktober 2026 ([receipt Fase 7](verification/T29-phase7-staging.md)): runbook 5.1-5.5 dan 5.7 lulus, termasuk jalur penuh hapus akun Google dan bentuk `amr` OAuth. Penautan akun (acceptance 7) terbukti dari UI tanpa query `auth.identities`; 5.6 tidak dijalankan; tag image tidak dicatat.
- Belum dijalankan: WebKit/Safari; NVDA manusia; `db:test` (tanpa migration; database lokal bersama gagal 3 assertion karena M5-N3).
- Risiko: N1 klasifikasi sesi OAuth bergantung jendela waktu `amr`; N2 memilih akun Google lain saat reautentikasi mengganti session tanpa pemberitahuan; N3 E2E Google bergantung pada blok Google di stack lokal bersama dan pin versi image `supabase/.temp` saat restart dari worktree (tanpa itu Storage gagal `42P10`).

Berikutnya: review dan merge PR T29. Lalu pemilik produk menjalankan [runbook T29](verification/T29-google-oauth-runbook.md) di staging (OAuth client, provider di dashboard, flag di `web.env`, smoke 5.1-5.7, hapus akun uji) sebelum flag dinyalakan untuk pilot (smoke selesai 25 Oktober 2026). Verifikasi brand consent screen Google dan URL kebijakan privasi masuk checklist production.

[Rencana](verification/T29-implementation-plan.md), [bukti](verification/T29-google-oauth.md), [gate review](verification/T29-gate-review.md), receipt [Fase 0](verification/T29-phase0-baseline.md) sampai [6](verification/T29-phase6-docs.md).

## T28 Pilihan Dengan AI / Tanpa AI di setiap import: DONE lokal, 21 Oktober 2026

Status T28: **DONE** (acceptance lokal). Setiap Upload di S02 membuka dialog pilihan (*Pakai AI* / *Baca tanpa AI*) untuk semua pengguna. Pengguna consent yang memilih Pakai AI langsung upload `ai`. *Baca tanpa AI* dengan consent aktif mengganti isi dialog dengan konfirmasi *Matikan AI untuk akun Anda?*; setelah dikonfirmasi, consent AI global dicabut (analisis aktivitas ikut berhenti) lalu batch `rules` di-upload. Kuota import AI habis hanya menonaktifkan *Pakai AI*. Dialog terkunci selama pilihan diproses.

- Pelaksana Fase 0-5: Claude (Opus 5.5). Gate review Claude (Opus 5.5) di sesi dan worktree terpisah pada `de511be`: **PASS**, tanpa P0-P2, empat P3 (G1-G4) diselesaikan di remediasi RV1-RV4 (`1e6ca91`..`bed98db`, di-fast-forward ke branch T28). Independensi terbatas (model sama).
- Dependensi: T26, T27 **DONE**; batas pemakaian AI (decision 0032) **DONE**. T28 adalah penambahan scope pengguna, tidak ada di `IMPLEMENTATION_PLAN.md` §5.
- Scope: dialog di setiap upload, konfirmasi dan pencabutan consent, revisi profil di state, kuota habis, disclosure netral, sinkron Retry. Mengingat pilihan, pilihan mode di Retry, fallback otomatis, dan pengembalian unit AI di luar scope.
- File: `src/features/import/{import-start.tsx,import-mode-dialog.tsx}`, `withConsentWithdrawn` di `src/domain/import/import-view.ts`, opsi `dismissible` di `src/components/ui/dialog.tsx`, `.import-mode-confirm*` di `globals.css`, 6 key copy en/id baru dan 2 dihapus; test unit dan E2E (`import-onboarding` +7 skenario; langkah *Use AI* di `import-review`, `m3`, `release-a11y`); aturan stack lokal di `README.md`/`AGENTS.md`.
- Keputusan: [decision 0038](decisions/0038-t28-import-mode-choice.md) mengubah 0033 #2 (dialog untuk semua pengguna; Tanpa AI mencabut consent global setelah konfirmasi) dan memperluas 0033 #10 (kuota habis). Plan menulis 0036, tetapi 0036 dan 0037 dipakai Gate M5 di `main`; T28 dinomori ulang ke 0038 saat merge (receipt Fase 4, gate review, dan remediasi masih menyebut 0036). Tanpa migration (parity tetap 38), tanpa RPC, route, worker, atau dependency baru.
- Checks: Fase 4 lint, typecheck, build exit 0; unit 134/1270; integration `import` 25, `ai` 13, `ai-usage` 9, `m3` 7; E2E `import` 16, `import-review` 10, `ai` 2, `ai-review` 11, `m2` 1, `m3` 2, `release` 21. Reviewer di worktree bersih: unit 134/1270, E2E `import` 16, `import-review` 10, `m3` 2, `release` 21. Remediasi: unit 134/1271, E2E `import` 18, `import-review` 10, `ai` 2, `release` 21. Setelah fast-forward: E2E `m3` 2, `ai-review` 11, `m2` 1.
- Belum dijalankan: `test:e2e:evidence`, `account-deletion`, `test:pdf`, `test:perf` (domain tidak disentuh); integration ulang setelah remediasi (hanya client dan test); NVDA manusia; staging.
- Risiko: Esc kedua yang dipaksa Chromium selama request menutup dialog; pencabutan yang sudah terkirim tetap selesai dan upload dilewati, state tetap jujur (decision 0038 #5, tidak diuji E2E). Rerun `test:e2e:import` setelah merge `main` (M5) gagal 14/18 karena storage lokal bersama kembali ke `v1.72.1` (sesi lain me-restart stack); kode T28 tidak berubah sejak bukti di atas.

Berikutnya: push dan PR `claude/t28-import-mode-choice`, lalu deploy staging lewat alur T25 dan uji kedua jalur dengan CV nyata.

[Rencana](verification/T28-implementation-plan.md), [bukti](verification/T28-import-mode-choice.md), [gate review](verification/T28-gate-review.md), [remediasi](verification/T28-review-remediation.md), receipt [Fase 0](verification/T28-phase0-baseline.md) sampai [4](verification/T28-phase4-regression.md).

## Gate M5 Pilot readiness: PASSED dengan pengecualian pemilik produk, 21 Oktober 2026

Verdict Gate M5: **PASSED dengan pengecualian pemilik produk** ([decision 0037](decisions/0037-m5-owner-exceptions.md)). Kriteria 1–10 dan 13 lulus lokal. Kriteria 11 dibaca balik untuk parity, Auth, bucket, mode AI, health, dan image. Lima butir (E1 bukti backup lengkap, E2 import `rules` di pilot, E3 EICAR, E4 teks PDF, E5 nilai Auth di dashboard) dikecualikan pemilik produk dan wajib dibuktikan sebelum production. Tanpa pengecualian itu, verdict reviewer adalah BLOCKED. Kutipan pemilik produk: "Catat sebagai pengecualian pemilik produk seperti p95 di 0034, lalu tulis verdict PASSED dengan pengecualian."

- Pelaksana Fase 0–7: Claude (Opus 5.5), branch `claude/m5-gate-review` dari `973e886`, PR #33. Reviewer Fase 8: Claude (Opus 5.5) pada `a9e5ac4`.
- Suite baru: `test:e2e:m5` (satu akun pilot dari daftar sampai login ditolak, semua baris, event, dan objek 0 setelah purge) dan `test:integration:m5` (7 skenario: metrik pilot, `rules` tanpa unit, penghapusan saat semua job aktif, retensi import, penarikan consent, isolasi, `ops:check`).
- Temuan: tanpa P0/P1. Satu P2 diperbaiki: RV-PW (`f92cc04`), `"playwright": "latest"` dari commit Storybook membuat semua `pnpm test:e2e:*` di `main` gagal sebelum test pertama. Fix-nya mem-pin 1.63.0 dan menambah unit penjaga. P3 M5-N1 sampai M5-N7 dicatat.
- Checks reviewer: lint, typecheck exit 0; unit 129/1181; integration `m5` 7, `release` 12, `account-deletion` 15; E2E `m5` 1, `release` 15. Setelah merge `main` dengan T27: unit 135/1262, E2E `m5` 1, `release` 21. Pelaksana: regresi 52 command lulus, clean rebuild 38 migration 21/1725 dengan tipe identik, p95 lokal baca ≤ 154,7 ms dan simpan ≤ 91,2 ms.
- Belum dijalankan: E1–E5 (dikecualikan), p95 hosted, NVDA manusia, `test:ai:live`.
- Lingkungan pilot, dibaca balik reviewer pada 21 Oktober: proyek hosted `Workpulse` (`cotmocgufdxjtiuakwdh`) melayani `myworkpulse.my.id` dan menurut pemilik produk dipakai bersama staging. Migration 38/38 (termasuk 37 dan 38), signup sampai verify dan login berjalan, bucket privat, satu job AI import `succeeded`, `get_operational_health` semuanya 0. Image web dan worker `sha-f9fff79…` sama dengan ujung `main` (dari `docker ps` host). Backup: hanya baris `backup: ok` 18 dan 19 Oktober yang ditunjukkan. `internal.pilot_participants` masih 0.
- Keputusan: [decision 0036](decisions/0036-shared-staging-pilot-project.md) menerima satu proyek untuk staging dan pilot 20 pengguna (menutup M5-E1). Syaratnya: migration hanya setelah lulus lokal dan setelah `backup: ok` hari itu, akun uji tidak didaftarkan `set_pilot_participant`, dan akun uji dihapus lewat S12 setelah smoke.
- Risiko: migration yang lolos uji lokal tetapi salah langsung mengenai pengguna pilot, dan restore `pg_dump` tidak memulihkan Storage. `db:test` di database lokal bersama gagal 3 assertion karena data sisa akun lain (M5-N3), sedangkan clean rebuild lulus.

Berikutnya: merge PR #33 ke `main` (perlu karena RV-PW). Disarankan menutup E1 dan E2 sebelum mendaftarkan peserta pilot pertama. Pilot berjalan, dan target metrik dievaluasi setelah 20 pengguna consenting (`T24-pilot-metrics-runbook.md`). Production tetap terhalang sepuluh BLOCKER di checklist T25 ditambah E1–E5.

[Laporan gate](verification/M5-gate-review.md), decision [0036](decisions/0036-shared-staging-pilot-project.md) dan [0037](decisions/0037-m5-owner-exceptions.md), [rencana](verification/M5-gate-review-plan.md), receipt [Fase 0](verification/M5-gate-phase0-baseline.md) sampai [6](verification/M5-gate-phase6-pilot-environment.md).

## T27 Bottom tab bar mobile: DONE lokal, 21 Oktober 2026

Status T27: **DONE** (acceptance lokal). Di ≤ 880 px, hamburger + drawer diganti header ringkas dan bottom tab bar lima slot (Dashboard, Activity, +, Projects, Profile) yang menyusut menjadi ikon saat scroll ke bawah. + membuka sheet composer dengan catatan langsung terfokus, menyimpan di tempat dengan toast, dan berbagi draft `quick-log-note` dengan `/activity/new`. Achievements, Timeline, CV, tema, dan keluar pindah ke sheet Menu lainnya dari header Profile. Desktop tidak berubah.

- Pelaksana Fase 0-6 dan gate review: Claude (Opus 5.5), atas permintaan pengguna; independensi review terbatas. Gate di worktree bersih pada `971e618`: **PASS**, tiga P2 ditemukan dan diperbaiki sebelum gate selesai (toast ganda, label tab aktif terpotong di 360 px, header tertahan setelah navigasi dari Menu lainnya), empat P3 (G4-G7).
- Dependensi: T04, T07, T25 **DONE**. T27 adalah permintaan terarah pengguna, tidak ada di `IMPLEMENTATION_PLAN.md` §5.
- Scope: navigasi mobile, composer sheet, Menu lainnya, inisial di tab Profile. Foto profil, back stack, gesture, dan desktop di luar scope.
- File: `src/components/layout/{navigation-routes.ts,use-scroll-chrome.ts,mobile-tab-bar.tsx,mobile-header.tsx,mobile-sheets.tsx,mobile-chrome.tsx}`, `src/components/ui/initials-avatar.tsx`; varian `sheet` di `activity-capture-form.tsx`; opsi `merge` di `useSessionDraft`; `viewport-fit=cover` di root layout; CSS dan copy en/id; `tests/e2e/mobile-tab-bar.spec.ts` masuk config release; langkah drawer di `app-frame` dan `release-keyboard` diganti.
- Keputusan: [decision 0035](decisions/0035-t27-mobile-tab-bar.md) mengganti Design.md §4.3 (drawer) dengan bottom tab bar. Plan menulis 0034, tetapi nomor itu dipakai closeout T25 di `main`; T27 dinomori ulang saat merge. Tanpa migration (parity tetap 38), tanpa route API atau dependency baru.
- Checks (20 Oktober 2026, sebelum merge `main`): lint, typecheck, build exit 0; unit 134/1261; E2E `release` 21 (termasuk 6 dari spec T27), `ui`, `auth`, `activity`, `m2`, `dashboard` masing-masing 1. Ulang di worktree bersih: lint, typecheck, unit 134/1261, `ui` 1, `release` 21. Merge `main` 21 Oktober hanya membawa dokumen T25/M5.
- Belum dijalankan: `test:e2e:evidence`, `projects`, `achievements`, `cv*`, `import*`, `ai*` (tidak menyentuh domain itu; app frame diuji oleh `ui`, `release`, `m2`); WebKit/Safari iOS (tidak ada di config, browser tidak terpasang); NVDA manusia.
- Risiko: keyboard iOS Safari saat composer dibuka hanya dibuktikan lewat desain (fokus sinkron di handler tap) dan Chromium (G4).

Berikutnya: review dan merge PR T27, uji composer di iPhone nyata, lalu follow-up foto profil (migration + storage) bila diinginkan.

[Rencana](verification/T27-implementation-plan.md), [bukti](verification/T27-mobile-tab-bar.md), [gate review](verification/T27-gate-review.md), receipt [Fase 0](verification/T27-phase0-baseline.md) sampai [5](verification/T27-phase5-e2e-regression.md).

## T25 Regression, aksesibilitas dan release handoff: DONE (lokal dan staging), 20 Oktober 2026

Status T25: **DONE**. Bukti lokal 11 Oktober tetap berlaku (entry T25 di bawah). Staging terverifikasi 16-20 Oktober 2026. Satu pengecualian dari pemilik produk: p95 hosted tidak diukur, ditunda dan wajib sebelum production ("p95 hosted saya tunda sebagai pengecualian pemilik produk, wajib diukur sebelum production"). Release checklist tetap **tidak siap untuk production**, dengan sepuluh BLOCKER terbuka.

- Review penutupan Claude (Opus 5.5) pada `181103f`: **PASS**, tanpa P0-P2, empat P3 baru (C1-C4) ditambah B6 dari review 7b.
- Dependensi T23, T24 **DONE**; Gate M4 **PASSED**.
- §1.17 backup: paket Free tanpa backup proyek. `deploy/staging/backup.sh` berjalan harian dari cron (12:30 UTC) dan menghapus salinan ≥ 29 hari sebelum dump. Bukti: dua baris `backup: ok` (18 dan 19 Oktober, `copies` 2 → 3), uji aturan prune oleh reviewer di container (29/30/40 hari dihapus, 0-28 hari tetap), restore 17 Oktober.
- §1.18 staging: migrasi 36/36, SMTP dan template, web/worker di server pribadi, smoke §8, recovery dari Gmail, `ops:check`. p95 hosted dikecualikan.
- File: receipt [Fase 7](verification/T25-phase7-staging.md) (bagian Penutupan dan baris basi B5), [runbook backup](verification/T25-backup-runbook.md), [checklist](verification/T25-release-checklist.md) (BLOCKER p95, bukti staging per baris, CI dicentang), [laporan handoff](verification/T25-release-handoff.md), [review penutupan](verification/T25-closeout-review.md), [decision 0034](decisions/0034-t25-staging-closeout.md), status 0031 dan rencana. Tanpa perubahan kode atau migration.
- Checks reviewer: aturan prune di container exit 0; `release-docs.test.ts` 7/7; `pnpm test` 1151/1151; `git diff --check` exit 0; AGENTS identik. Regresi lokal tidak diulang, karena tidak ada perubahan kode sejak Fase 8 selain usage limits dan T26 yang punya gate sendiri.
- Belum dijalankan: p95 hosted; penghapusan salinan pertama di server (run 16 November 2026, C1); EICAR di host; pencocokan teks PDF di staging; NVDA nyata.
- Risiko: versi `backup.sh` di server tidak terbukti dari bukti yang ditempel (C2); menurut catatan terakhir staging memakai image `sha-1de7318…`, yang belum memuat migration 37-38 (usage limits, T26).

Berikutnya: **Gate M5** (review milestone Claude). Lalu deploy `main` ke staging (migration 37-38 bersama image worker baru) dan uji import tanpa AI dengan CV nyata. Sebelum production: sepuluh BLOCKER di checklist, termasuk p95 hosted (harness di branch lokal `claude/t25-perf-staging`).

## T26 Import CV tanpa AI (parser aturan): DONE lokal, 20 Oktober 2026

Status T26: **DONE** (acceptance lokal). Pengguna tanpa consent AI kini dapat mengimpor CV PDF/DOCX: dialog pilihan netral (*Pakai AI* / *Baca tanpa AI*, fokus awal di judul) menentukan `extraction_mode` batch saat upload. Batch `rules` dibaca parser aturan di parser thread yang terisolasi, divalidasi dengan grounding yang sama dengan AI, lalu di-stage dan dibuka untuk review S03 dalam satu transaksi, tanpa `ai_jobs`, tanpa consent, dan tanpa unit AI.

- Pelaksana Fase 0-5: Claude (Opus 5.5). Gate review Claude (Opus 5.5) pada `650b375`: **PASS**, tanpa P0-P2, tujuh P3 (N1-N7). Fase 6 ditulis reviewer, termasuk perbaikan N5.
- Dependensi: T15, T16, T17, T23 **DONE**; Gate M3/M4 **PASSED**; batas pemakaian AI (decision 0032) gate PASS. T25 tetap PARTIAL dan tidak disentuh.
- Scope: profil, experience, education, skills. Achievement dari bullet, sertifikasi, proyek, lokasi, dan pilihan tanpa AI bagi pengguna yang sudah consent di luar scope.
- File: migration `20261019090000_t26_import_rules_extraction.sql` (ke-38) dan pgTAP `import_rules.test.sql`; `src/domain/import/rules-extract.ts`; parser thread, worker import, gateway, service dan route upload (`x-extraction-mode`); `import-mode-dialog.tsx`, prop `focusTitle` pada `Dialog`, S02/S03, 14 key copy en/id; test unit/integration/E2E.
- Keputusan: [decision 0033](decisions/0033-t26-import-rules-extraction.md) mengubah 0021 #1 (consent hanya untuk mode `ai`). Kode permanen baru `IMPORT_RULES_FAILED`.
- Checks (reviewer, 20 Oktober 2026): lint, typecheck, `worker:check`, `db:lint`, build exit 0; unit 121/1151; pgTAP 21/1725; integration `account-deletion` 15, `import` 25, `import-commit` 12, `import-review` 6, `m3` 7, `release` 12, `ai-usage` 9, `ai` 13, `ai-review` 21, `storage` 1; E2E `import` 11, `import-review` 10, `m3` 2, `release` 15, `ai` 2, `ai-review` 11, `m2` lulus.
- Belum dijalankan: `test:e2e:evidence`, `test:e2e:account-deletion`, `test:pdf`, `test:perf` (domain tidak disentuh); uji CV nyata; NVDA manusia.
- Risiko: T26 bertumpuk di branch usage limits yang belum di-push (N1); migration dan worker harus dideploy bersamaan (N2).

Berikutnya: push dan PR branch usage limits lalu T26, kemudian deploy staging lewat alur T25. Uji kualitas ekstraksi dengan 5-10 CV nyata milik pemilik produk.

[Rencana](verification/T26-implementation-plan.md), [bukti](verification/T26-import-rules-extraction.md), [gate review](verification/T26-gate-review.md), receipt [Fase 0](verification/T26-phase0-baseline.md) sampai [5](verification/T26-phase5-e2e-regression.md).

## Batas pemakaian AI per akun untuk pilot: DONE lokal, 18 Oktober 2026

Pendaftaran pilot terbuka, jadi setiap request yang mengantrekan attempt provider kini dibebankan satu unit di database, dalam transaksi yang sama dengan job: `analysis` 20/hari dan 200/bulan, `import` 3/hari dan 5/bulan, kapasitas bersama 2.000/hari (UTC). Angka disetujui pengguna 18 Oktober 2026. S06 dan S02 menampilkan batas, waktu reset dalam timezone profil, dan jalur manual. Paket ada di `internal.ai_plans` (`free`, `unlimited`) sebagai kaitan billing nanti. Migration ke-37 `20261018090000_ai_usage_limits.sql`.

- Checks: lint, typecheck, `db:lint` exit 0; unit 119/1084; pgTAP 20/1638; integration `ai-usage` 9/9, `ai` 13/13, `ai-review` 21/21, `storage` 1/1, `import` 21/21, `import-commit` 11/11, `import-review` 6/6, `m3` 7/7, `account-deletion` 14/14, `release` 12/12; `test:e2e:import` 7/7, `test:e2e:m3` 2/2 (setelah drift indeks Storage lokal diperbaiki).
- Gate review 20 Oktober 2026: **PASS**, tanpa P0-P2, lima catatan P3; `test:e2e:ai` 2/2 dan `test:e2e:ai-review` 11/11 ditambahkan.
- Belum terverifikasi: staging belum dimigrasi.

[Decision 0032](decisions/0032-ai-usage-limits.md), [receipt](verification/ai-usage-limits.md), [gate review](verification/ai-usage-limits-gate-review.md).

## T25 Regression, aksesibilitas dan release handoff: PARTIAL, 11 Oktober 2026 (historis)

Ditutup DONE 20 Oktober 2026 (entry teratas). Status saat entry ini ditulis: **PARTIAL**. Semua bukti lokal lulus dan gate review lulus setelah remediasi RV1. Staging (Fase 7) **sebagian**: migrasi hosted (Fase 7a), SMTP dan template, deploy web/worker di server pribadi, smoke §8, dan uji ulang recovery dari Gmail setelah PR #19 lulus. Backup harian `pg_dump` dan latihan restore lulus 17 Oktober 2026; retensi ≤ 30 hari belum terverifikasi sampai dua run cron tercatat. Kalimat selesai rencana ("integrasi nyata diverifikasi di staging") belum terpenuhi penuh.

- Pelaksana: Claude Sonnet 5.5 (Fase 0-8). Gate review Claude (Opus) pada `4574d9a`: satu P2 (RV1), enam P3 (N1-N6), tanpa P0/P1. P2 susulan N7 (runbook §3 tidak mencakup template email dan konfigurasi Auth hosted) ditemukan reviewer saat menyiapkan migrasi hosted dan ditutup sebagai perbaikan dokumen. Klaim N7 bahwa bucket tidak dibuat migration keliru (migration T05 membuatnya) dan sudah dikoreksi.
- RV1 (snapshot aria gagal pada checkout CRLF) diperbaiki reviewer atas permintaan pengguna di `617cae3`; review ulang lulus. Fase 9 (decision, laporan handoff, README) juga ditulis reviewer, jadi remediasi dan dokumen itu tidak direview pihak independen.
- Dependensi T24, T23 **DONE**; Gate M4 **PASSED**. Keenam keputusan produk §2.4 disetujui pengguna 10 Oktober 2026 ("Setuju semua").
- Rujukan: PRD §2 R01-R10, §4, §5 M5; rencana T25 dan Gate M5.

[Rencana](verification/T25-implementation-plan.md), [laporan handoff](verification/T25-release-handoff.md), [matriks](verification/T25-release-matrix.md), [gate review dan remediasi](verification/T25-review-remediation-plan.md), [decision 0031](decisions/0031-t25-release-handoff.md), [runbook rilis](verification/T25-release-runbook.md), [checklist](verification/T25-release-checklist.md), receipt [Fase 0](verification/T25-phase0-baseline.md) sampai [8](verification/T25-phase8-regression.md) dan [8b](verification/T25-phase8b-remediation.md).

Yang selesai:

- **Penjaga katalog.** `release_catalog.test.sql` membaca katalog dan gagal pada tabel `public` tanpa RLS atau guard tulis, privilege `anon`, grant API pada `internal`, `security definer` tanpa `search_path`, fungsi `public` untuk `anon`, `USAGE` skema `internal` untuk `anon`, dan bucket publik. Setiap aturan terbukti dapat gagal.
- **Isolasi dua akun.** `test:integration:release`: 18 tabel dan 47 parameter RPC ber-ID dari katalog, ID asing dijawab sama dengan ID acak, RPC worker ditolak untuk peran API, storage tiga kategori dan tiga route unduh tertutup, penghapusan diterapkan ulang setelah restore.
- **Health operasional.** `get_operational_health()` (service role) dengan delapan hitungan tanpa konten; `pnpm ops:check` exit 0/2/1.
- **Aksesibilitas.** Kontras 37 pasangan token dua tema; matriks 20 keadaan layar S01-S14 × 360/1440 × light/dark plus 8 tampilan id dengan Axe; teks 200%; journey keyboard dan empat dialog; snapshot aria terkunci; bundle browser tanpa rahasia server.
- **Copy S12.** Satu kalimat en/id bahwa WorkPulse mencatat jenis aksi tanpa isinya.
- **Rebuild dan build.** 36 migration dari nol di stack sekali pakai, pgTAP 20/1638, tipe identik; `pnpm build`, `/api/health` 200, `worker:check`.
- **Runbook dan checklist** rilis dengan sembilan BLOCKER production. `db push` saja bukan deploy: template email Auth dan Site URL hanya ada di `config.toml` dan diatur terpisah (runbook §3 langkah 2-3).

File berubah:

- Database: `supabase/migrations/20261012090000_t25_operational_health.sql`, `supabase/tests/database/{release_catalog,operational_health}.test.sql`, `src/server/supabase/database.types.ts`.
- Source: `src/styles/tokens.css`, `src/app/globals.css`, `src/i18n/messages.ts`, `src/features/account/delete-account-card.tsx`, `src/features/{achievement/achievement-detail,project/project-detail}.tsx`; worker `workers/ops-check.ts`.
- Test: `tests/integration/release-{ownership,restore}.test.ts`, `tests/unit/{theme-contrast,ops-check,release-docs,aria-snapshot-compare}.test.ts`, `tests/e2e/release-{a11y,keyboard}.spec.ts`, `tests/e2e/helpers/{release-fixture,aria-snapshot}.ts`, `playwright.release.config.ts`.
- Konfigurasi dan dokumen: `package.json` (`test:integration:release`, `test:e2e:release`, `ops:check`), `.env.example` (ambang alert), README, decision 0031, dokumen dan receipt T25.

Migration dan keputusan: satu migration forward-only, parity **36/36** (merge `origin/main` di Fase 0 membawa fix T24 G1 sebagai migration ke-35). Defect yang diperbaiki: D9, D11/D12 (P2), D10 (P3), RV1 (P2).

Checks (hasil aktual):

- **Reviewer pada `4574d9a` (worktree bersih):** lint, typecheck, `db:lint`, `worker:check`, `git diff --check` exit 0; unit **117/1064**; pgTAP **20/1638**; migration **36/36**; `test:integration:release` **12**; `ops:check` exit 0 dan exit 1 untuk env tidak valid, backend tidak terjangkau, key salah; `test:e2e:m2` 1, `test:e2e:evidence` 8, `test:e2e:account-deletion` 7; `test:e2e:release` 14/15 (RV1).
- **Setelah RV1 pada `617cae3` (worktree baru, golden CRLF):** `test:e2e:release` **15/15**; unit **118/1068**; lint, typecheck exit 0.
- **Pelaksana (Fase 8):** 52 command regresi §7 lulus, termasuk semua suite T02-T24 dan Gate M2/M3/M4; `test:perf` p95 baca ≤ 192,1 ms, simpan ≤ 130,6 ms; nol akun `t25-*` tersisa.

Belum dijalankan:

- Fase 7 staging: p95 hosted. Sisanya lulus 17 Oktober 2026 (lihat di bawah).
- Retensi backup ≤ 30 hari: dua baris `backup: ok` dari cron ([runbook backup](verification/T25-backup-runbook.md) §4 langkah 4). Restore dengan baris pengguna, dan objek Storage yang tidak ikut backup.
- Pemeriksaan screen reader NVDA oleh manusia.
- Reviewer tidak mengulang clean rebuild Fase 5, `test:perf`, dan suite §7 lain; hasil pelaksana berlaku.

Risiko/batas: P3 terbuka N3 (assertion insert belum spesifik `42501`), N5 (skenario 2/3 sebagai rangkaian test), N6 (NVDA), O1-O13 di receipt fase, termasuk kebocoran akun `wp-*` suite lama (O3).

Bukti lokal saja; bukan bukti production. Release checklist: **tidak siap untuk production**.

Fase 7a (migrasi hosted ke staging Workpulse oleh ChatGPT, [brief](verification/T25-phase7-hosted-migration-handoff.md), [receipt](verification/T25-phase7-staging.md)) **direview 13 Oktober 2026 tanpa P0–P2** ([review](verification/T25-phase7a-review.md)). Parity 36/36, bucket privat, katalog, privilege `get_operational_health`, `ops:check`, Site URL, dan redirect terbukti di hosted; reviewer memeriksa ulang riwayat migration, bucket, tabel, dan akses `anon` lewat query baca. Dua template email belum terpasang (paket Free butuh SMTP kustom), sehingga verifikasi email dan recovery di staging belum berfungsi. Paket Free tidak menyediakan backup proyek.

Fase 7b (17 Oktober 2026, [receipt](verification/T25-phase7-staging.md#lanjutan-17-oktober-2026-deploy-server-pribadi-dan-smoke)): pengguna men-deploy web, worker, ClamAV, dan dua Gotenberg di server pribadi dengan domain lewat Cloudflare. `/api/health` 200 dari luar dan cron `ops:check` `status: ok`. Smoke §8: evidence sampai `ready`, impor DOCX, export PDF (di bawah 15 detik), dan penghapusan akun dua kali sampai `auth.users`, `profiles`, dan `storage.objects` nol; hasil browser dilaporkan pengguna, hitungan nol diperiksa Claude lewat query read-only. AI dilewati. Temuan S1 (P2): recovery yang diklik dari Gmail berakhir di dashboard karena cookie `wp-recovery-flow` `SameSite=Strict`; diperbaiki ke `Lax` dengan E2E klik lintas origin di `59c2d69`, [PR #19](https://github.com/FeverEpidemic/workpulse/pull/19). S2/S3 (P3): tag image `main` yang dapat berubah, dan path contoh panduan cron.

Lanjutan 17-18 Oktober 2026 ([receipt](verification/T25-phase7-staging.md#uji-ulang-dan-keputusan-17-oktober-2026-malam)): PR #19 di `main` (merge `1de7318`) dan recovery dari Gmail sampai `/update-password` (dilaporkan). DKIM MXroute terpasang. Pemilik produk memilih backup opsi B (`pg_dump` harian di server, salinan dihapus pada umur 29 hari) dan rate limit pilot. Run manual pertama dan latihan restore di stack sekali pakai lulus; cron harian terpasang. Server memakai tag `sha-1de7318…` (S2, dilaporkan).

[Review Fase 7b](verification/T25-phase7b-review.md) (18 Oktober 2026): belum lulus karena satu P2 (B1). `backup.sh` hanya mem-prune setelah dump sukses, jadi dump yang gagal terus membuat salinan lama melewati 30 hari. Ada enam P3, tanpa P0/P1. B1 dan B2 diperbaiki di repo hari itu (prune sebelum dump, termasuk `.partial-*`); harness lulus 14/14.

Berikutnya: pasang `backup.sh` baru di server; dua baris `backup: ok` dari cron, lalu BLOCKER retensi di checklist dinilai ulang; p95 hosted. Lalu Gate M5 (tidak dapat PASSED sebelum retensi backup terverifikasi).

## CI/CD GitHub Actions, tooling, 16 Oktober 2026

Status: **PARTIAL**. CI (`checks`, `database`) hijau di PR #17 dan sudah di `main`. CD: job `images` membangun dan menguji image `workpulse-web` dan `workpulse-worker`, lalu mempublikasikannya ke GHCR saat push ke `main` atau tag `v*`; belum ada deploy ke host. Tidak mengubah status T01-T25 atau gate release. Detail: [ci-github-actions](verification/ci-github-actions.md).

## Storybook AI setup, tooling lokal, 10 Oktober 2026

Status: **DONE** untuk permintaan terarah pengguna. Tidak mengubah status T01-T25 atau gate release. Dependensi: aplikasi dan shared primitives yang sudah tersedia serta bootstrap Storybook pengguna.

- Scope selesai: preview dengan CSS/font/provider nyata, App Router, tema light/dark dan locale en/id; addon MSW 3.0.3, MSW 2.15.0, worker publik; tujuh file story colocated (29 story), tepat satu `CssCheck`, tanpa tag `needs-work`; contoh scaffold dihapus setelah story aplikasi lulus.
- File: `.storybook/{main.ts,preview.tsx,msw-handlers.ts}`, `src/components/ui/{button,badge,input,textarea,select,dialog,revision-conflict}.stories.tsx`, `public/mockServiceWorker.js`, package/lockfile, build allowlist pnpm, ESLint ignores. Konfigurasi Storybook awal pengguna dipertahankan.
- Verifikasi aktual: `npx vitest --project storybook run` **7 file / 29 test PASS**; `pnpm typecheck`, `pnpm lint`, `pnpm build-storybook` dan `git diff --check` **PASS**. QA Chromium atas static build: **28 render** (7 target × 2 tema × 360/1440px), tanpa horizontal overflow; native Escape dan focus return lulus di empat kombinasi. Delapan screenshot input/dialog telah diinspeksi. Kontras tombol primary: light **5,09:1**, dark **7,53:1**.
- Tidak ada migration atau keputusan produk. Tidak menjalankan regresi database, worker, PDF maupun Next.js production build karena perubahan ini hanya tooling/story; bukan bukti integrasi production. Warning tooling nonfatal dan batas pengujian dicatat di laporan.
- Rencana: [storybook-ai-setup-plan.md](verification/storybook-ai-setup-plan.md). Bukti dan delivery gate antislop: [storybook-ai-setup.md](verification/storybook-ai-setup.md).
- Berikutnya: gunakan `pnpm storybook` untuk katalog lokal. T25 tetap mengikuti checkpoint proyek sebelumnya.

## T24 — Instrumentation dan performance, acceptance lokal — 10 Oktober 2026

Status T24: **DONE** (acceptance lokal). Ke-18 poin acceptance §1 terbukti lokal. Target performa terbukti pada satu mesin pengembangan, bukan di layanan hosted (T25).

- Pelaksana: Claude Sonnet 5.5 (Fase 0-6). Gate review Claude (Opus) pada `0f5aeeb`: tanpa P0-P2, delapan P3 (G1-G8).
- Reviewer juga menulis dokumen Fase 7 (decision, runbook, laporan, README) setelah gate, jadi bagian dokumen itu tidak direview pihak independen.
- Dependensi T23, T21/T22, T16, T12, T06/T08/T09 **DONE**; Gate M4 **PASSED**.
- Rujukan: PRD §4 *Performance targets* dan *Privacy*, PRD §5 *Pilot measures*, rencana M5.

[Rencana](verification/T24-implementation-plan.md), [bukti](verification/T24-instrumentation-performance.md), [gate review](verification/T24-gate-review.md), [decision 0030](decisions/0030-t24-instrumentation-performance.md), [runbook metrik pilot](verification/T24-pilot-metrics-runbook.md), [hasil perf](verification/T24-perf-results.json), receipt [Fase 0](verification/T24-phase0-baseline.md) sampai [6](verification/T24-phase6-regression.md).

Yang selesai:

- **Event produk.**
  - Sepuluh trigger `AFTER` pada delapan tabel kanonis menulis `internal.product_events` dalam transaksi domain.
  - Lima event: `activity_saved`, `career_record_created`, `achievement_confirmed`, `import_committed`, `cv_export_finished`.
  - Properti dibatasi CHECK allowlist (enum dan integer berbatas). Tidak ada teks, ID record, nama file, atau email.
  - Edit, baca, retry idempotent, dan transaksi yang rollback tidak menghasilkan event. `local_date` mengikuti zona waktu profil.
- **Kohort pilot.**
  - `set_pilot_participant` (service role) mendaftarkan akun yang dibuat setelah epoch instrumentasi. Penarikan diri bersifat final.
  - Akun fixture dan test tidak pernah didaftarkan.
- **Laporan.** `get_pilot_metrics(p_as_of)` (service role) menghitung activation 24 jam, value completion 7 hari, return capture 28 hari (minggu ISO di zona profil), dan export reliability per transisi terminal tanpa `ACCOUNT_DELETING`. Setiap ukuran punya `eligible`, `achieved`, `pending`, `rate` (NULL bila kosong), dan target hipotesis.
- **Akses dan penghapusan.** Tabel internal tanpa privilege role API. Event dan baris peserta ikut terhapus lewat FK cascade ke `profiles` saat jalur T23 menghapus akun. Fungsi T23 tidak diubah.
- **Performa.** `pnpm test:perf` men-seed dua akun dengan dataset PRD lewat RPC pengguna, lalu mengukur 10 operasi baca dan 6 operasi simpan di lapisan service dengan 50 sampel warm per operasi. Query plan Fase 4 tidak memenuhi kriteria indeks, jadi tidak ada migration indeks.

File berubah:

- Database: `supabase/migrations/20261011090000_t24_product_events.sql`, `supabase/tests/database/product_events.test.sql` (134 assertion), `src/server/supabase/database.types.ts` (dua fungsi `public`).
- Test: `tests/integration/product-events.test.ts`, `tests/perf/{perf-support,seed,stats,read-write.test}.ts`, `tests/unit/perf-stats.test.ts`, `vitest.perf.config.ts`.
- Konfigurasi dan dokumen: `package.json` (`test:integration:product-events`, `test:perf`), README, AGENTS, decision 0030, runbook, laporan verifikasi, `T24-perf-results.json`, receipt dan gate review.
- Tidak ada perubahan UI, i18n, worker, atau fungsi RPC T02-T23.

Migration dan keputusan: satu migration forward-only, parity **34/34**. Decision 0030 mencatat delapan keputusan produk §2.4 yang disetujui pengguna pada 10 Oktober 2026, alasan memakai trigger alih-alih mengubah RPC, allowlist, hasil dan batas metode perf, serta batas definisi yang diterima. G2 (draft achievement kosong menghitung Activation) diterima pengguna untuk pilot.

Checks (hasil aktual):

- **Reviewer pada `0f5aeeb`:**
  - lint, typecheck, `worker:check`, `db:lint`, dan `git diff --check f6b5237..HEAD` semuanya exit 0;
  - unit **114/1041**; pgTAP **18/1573**; migration **34/34**;
  - integration product-events **9**, account-deletion **14**, import-commit **11**, cv-export **35**;
  - `test:perf` 1 file / 3 test. p95 baca tertinggi **192,4 ms** (target 2.000), p95 simpan tertinggi **91,9 ms** (target 1.000). p95 dihitung ulang dari sampel mentah, baik run reviewer maupun file hasil pelaksana, dan cocok;
  - katalog: tiga tabel internal hanya punya grant `postgres`, dua RPC hanya dapat dieksekusi `service_role`.
- **Pelaksana (Fase 5-6):**
  - tiga run `test:perf` dengan p95 tertinggi 206,2 ms (baca) dan 198,4 ms (simpan);
  - seluruh command regresi §7 exit 0 tanpa rerun, termasuk semua suite integration/E2E T02-T23 dan Gate M2/M3/M4. Rinciannya: unit 114/1041, pgTAP 18/1573, product-events 9, E2E m2/m3/m4 lulus dengan env AI dikosongkan;
  - nol akun `t24-*` tersisa.

Belum dijalankan:

- Reviewer tidak mengulang suite E2E dan `pnpm build`. T24 tidak mengubah UI, worker, atau kode aplikasi selain tipe, dan hasil pelaksana pada `d77d27f` berlaku.
- `test:ai:live` (T24 tanpa AI).
- Pengukuran performa di staging atau hosted, dan performa yang dirasakan browser (T25).

Risiko/batas: P3 terbuka (detail di gate review):

- G1 (sudah diperbaiki): `get_pilot_metrics` kini hanya membaca event sampai `p_as_of` lewat migration `20261011100000_t24_pilot_metrics_as_of.sql` (parity **35/35**), dengan pgTAP 9.6. `db:test` 18/1577, `db:lint`, `db:types` (tanpa diff), dan integration product-events 9 lulus.
- G2: draft achievement kosong menghitung Activation (diterima untuk pilot).
- G5: batas metode perf: satu mesin, satu pengguna, loopback, tanpa evidence, buffer tidak dikosongkan.
- G7: loop N+1 di `get_cv_review_summary` dan `loadSkills` tanpa batas di `achievement-service.ts`.
- Suite lama membocorkan akun di database lokal (226 profil sebelum T24, 229 sesudah regresi). Di luar scope T24.

Bukti lokal saja; bukan bukti production.

Berikutnya: **T25 Regression, aksesibilitas dan release handoff** (pengukuran staging, alert backlog penghapusan dan cleanup, verifikasi retensi backup, kalimat pemberitahuan event di S12, release checklist). Gate M5 ditinjau setelah T25.

## T23 — Account deletion dan retention, acceptance lokal — 10 Oktober 2026

Status T23: **DONE** (acceptance lokal). Poin acceptance §1 terbukti lokal; §1.13 terbukti sebagian: durasi purge lokal tercatat, tetapi retensi backup ≤ 30 hari *belum terverifikasi* (T25).

- Pelaksana: Claude Sonnet 5.5 (Fase 0–8, draf Fase 9). Gate review Claude (Opus) pada `f29e682`: tanpa P0–P2, sepuluh P3 (F1–F10).
- Tinjauan UI antislop (mode *during*, dipilih pengguna) menemukan F8: error dialog yang sudah ditutup tampil lagi saat dibuka ulang. Reviewer memperbaikinya di `7ad7d91` dengan test yang terbukti gagal tanpa perbaikan. Reviewer juga memperbaiki copy F10 dan dokumen F2/F3 saat closeout. Bagian ini tidak independen penuh.
- Dependensi T22, T21, T17, T10/T11, T05, T02/T03 **DONE**. Gate M4: Fase 0–6 dikerjakan dan suite `m4` lulus, tetapi verdict reviewer belum tertulis di `M4-gate-review.md`. Pengguna menegaskan (10 Oktober 2026) bahwa Gate M4 sudah dikerjakan dan T23 boleh ditutup (gate review F1).
- Rujukan: R01, PRD *Deletion*/*Data minimization*/*Failures*, S12, S03, S14, DB §4/§5/§6.

[Rencana](verification/T23-implementation-plan.md), [bukti](verification/T23-account-deletion-retention.md), [gate review](verification/T23-gate-review.md), [decision 0029](decisions/0029-t23-account-deletion-retention.md), [runbook retensi](verification/T23-retention-runbook.md), [screenshot](verification/T23-screenshots/), receipt [Fase 0](verification/T23-phase0-baseline.md)–[8](verification/T23-phase8-regression.md).

Yang selesai:

- **S12 *Privacy and account*.**
  - Dialog meminta password saat ini. Password diverifikasi pada client Auth sekali pakai dengan email dari session.
  - Dialog menampilkan hitungan data yang hilang dan meminta pengguna mengetik email akun.
  - Lalu `begin_account_deletion` (service role), ban, sign-out global, hapus cookie, redirect `/sign-in?notice=accountDeleted`.
  - Tanpa masa tenggang dan tanpa undo.
- **Guard tulis.** Trigger `zz_guard_account_writable` ada pada 17 tabel `public` ber-`user_id` + `profiles` dan menolak request pengguna untuk akun `deleting` (`42501 ACCOUNT_DELETING`). Test katalog gagal bila ada tabel baru tanpa trigger.
- **Antrean dan purge.**
  - `internal.account_deletions` tanpa FK, dengan claim, lease 120 detik, token, dan CAS.
  - `purge_account_data` mengantrekan semua key baris + objek kanonis di prefix sebelum DELETE berurutan dalam satu transaksi; profil disisakan sebagai tombstone.
  - Worker lalu menghapus user Auth (404 = selesai). `verify_account_purges` menandai `completed` hanya bila prefix kosong dan tidak ada job cleanup terbuka.
  - Backlog dibaca lewat `get_account_deletion_backlog`; receipt dipangkas setelah 30 hari.
- **Session.** Akun `deleting` dianggap belum masuk (`getRequestContext`); sign-in ulang mendapat pesan kredensial generik (anti-enumerasi).
- **Retensi.**
  - Batch import `review` yang idle 30 hari dibatalkan dan dipurge.
  - Snapshot export dikosongkan saat PDF dipurge dan 24 jam setelah export gagal.
  - `retry_cv_export` menolak `EXPORT_RETRY_UNAVAILABLE` bila CV berubah, terblokir, atau snapshot kosong; S14 mengikuti aturan yang sama.
  - S03 menampilkan tanggal pembatalan otomatis.

File berubah:

- Database: `supabase/migrations/20261009090000_t23_account_deletion.sql`, `20261009100000_t23_retention.sql`, `supabase/tests/database/{account_deletion,retention}.test.sql`, `database.types.ts`.
- Domain dan server: `src/domain/account/deletion.ts`, `src/domain/import/{review-retention,review-view}.ts`, `src/domain/cv/{contracts,export-view}.ts`, `src/server/auth/{reauthenticate,clear-cookies,adapter,context,actions,errors}.ts`, `src/app/sign-in/page.tsx`.
- Fitur dan UI: `src/features/account/{deletion-service,actions,delete-account-card,delete-account-state}.ts(x)`, `src/features/profile/profile-workspace.tsx`, `src/features/import/{import-review,import-review-view-service}.ts(x)`, `src/features/cv/{cv-errors,export-service}.ts`, `src/components/ui/field-control.tsx`, `src/i18n/messages.ts`, `src/app/globals.css`.
- Worker: `workers/{account-deletion-worker,supabase-account-deletion-gateway}.ts` (baru), `workers/{run,bootstrap,import-worker,export-worker,supabase-import-gateway,supabase-export-gateway}.ts`.
- Test: sembilan file unit baru dan perluasan unit lama; integration `account-deletion{,-support}.ts`, `retention.test.ts`; E2E `account-deletion.spec.ts`, `helpers/account-deletion-worker.ts`, `playwright.account-deletion.config.ts` (port 3015).
- Konfigurasi dan dokumen: `package.json` (`test:integration:account-deletion`, `test:e2e:account-deletion`), README, decision, runbook, laporan verifikasi, screenshot.

Migration dan keputusan: dua migration forward-only, parity **33/33**. `retry_cv_export`, `expire_cv_exports`, dan `guard_cv_export_row` diganti; fungsi T02–T22 lain tidak diubah. Decision 0029 mencatat tujuh keputusan produk §2.4 yang disetujui pengguna 8 Oktober 2026, hasil probe cascade/Auth, guard yang dipersempit ke role `authenticated` (diterima reviewer), argumen race, dan sisa risiko access token.

Checks (hasil aktual):

- **Reviewer:**
  - lint, typecheck, `worker:check`, `db:lint`, build, `db:types` tanpa diff, `db diff` tanpa perubahan, dan `git diff --check` semuanya exit 0;
  - unit **113/1034** pada `f29e682`, **113/1035** setelah `7ad7d91`; pgTAP **17/1439**;
  - integration account-deletion **14**, cv-export **35**, import **21**, import-review **6**, evidence **14**, storage **1**, m4 **17**;
  - E2E account-deletion **7** (setelah `7ad7d91`), cv-export **12**, auth **1**, m2 lulus;
  - probe PostgREST: `ACCOUNT_DELETING` untuk RPC tanpa cek sendiri.
- **Pelaksana (Fase 8, `56ff182`):** 44 command §7 exit 0, termasuk semua suite integration/E2E domain T02–T22 dan Gate M2/M3/M4. Requested → completed **1,9 detik** lokal.

Belum dijalankan:

- Reviewer tidak mengulang suite domain lain di §7; kode tidak berubah sejak run pelaksana, selain dialog S12 (`7ad7d91`) dan copy F10.
- `test:ai:live` (T23 tanpa AI).
- Verifikasi hosted: purge ≤ 24 jam dan backup ≤ 30 hari (T25).

Risiko/batas: P3 terbuka (detail di gate review):

- F1: verdict reviewer Gate M4 belum tertulis.
- F4: test guard integration menerima dua pesan error.
- F6: objek non-kanonis menahan receipt, race tidak diuji paralel, access token membaca sampai `exp`, backup belum terverifikasi.
- F9: suite E2E sensitif terhadap rate limit Auth lokal bila diulang tanpa jeda.

Bukti lokal saja; bukan bukti production.

Berikutnya: **T24 Instrumentation dan performance** (event analytics termasuk penghapusan akun, p95, metrik backlog `get_account_deletion_backlog`). Sebelum milestone M5 ditutup, verdict Gate M4 sebaiknya dituliskan.

## Gate M4 — Master CV dan PDF, integration review — 9–10 Oktober 2026

Status Gate M4: **PASSED** (acceptance lokal). Verdict ditulis 10 Oktober 2026 pada HEAD `f10e6ac`, setelah T23 ditutup. Secara kronologis gate ini dikerjakan sebelum T23 (Fase 0–6 pada 9 Oktober 2026, `ea64239`…`7e874b6`). Kalimat gate: *F07 end-to-end lolos; snapshot/provenance/override terjaga dan PDF dapat dibaca serta dicari.* Dependensi T18–T22 **DONE**.

- Pelaksana: Claude Sonnet 5.5 (Fase 0–6). Reviewer: Claude (Opus), Fase 7.
- Independensi: perbaikan dikerjakan oleh pelaksana yang juga menemukan temuannya. Reviewer menilai ulang diff perbaikan dan menjalankan ulang suite-nya.

[Laporan gate dan verdict](verification/M4-gate-review.md), [rencana](verification/M4-gate-review-plan.md), receipt [Fase 0](verification/M4-gate-phase0-baseline.md)–[5](verification/M4-gate-phase5-regression.md).

Yang dikerjakan:

- **Journey F07 di browser** `tests/e2e/m4-cv-journey.spec.ts` (`test:e2e:m4`, `playwright.m4.config.ts` port 3016). Alurnya: graduate dengan keyboard → S04 → S13 (parent ikut, label id, override berkarakter Indonesia, urutan) → S14 → renderer Chromium nyata → *Download PDF* → ekstraksi pdf.js. Lalu S08 *Add to CV*, *Keep my wording*, delete sumber yang memblokir, sha256 PDF lama tetap, Retry/Regenerate dengan keyboard, isolasi akun B, Axe, dan 360 dark.
- **Integration lintas domain** `tests/integration/m4-cv-output.test.ts` (`test:integration:m4`, 17 test). Skenario:
  - provenance import setelah purge, dan delete activity sumber;
  - override, refresh, dan Replace;
  - delete enam tipe sumber, reopen, relink, dan profil;
  - evidence ClamAV tidak masuk PDF, dan edit saat export;
  - nol panggilan AI, CV panjang multipage, dan isolasi di service, RPC, Storage, serta reconcile.
- **Tiga perbaikan P2**, masing-masing dengan test yang terbukti gagal lebih dulu:
  - RV-A11Y `3a6d8fb`: kolom preview S13/S14 yang dapat digulir menjadi region berlabel yang dapat difokuskan (WCAG 2.1.1);
  - RV-QL `e67b8a6`: `onBeforeInput` Quick log tidak lagi melempar `TypeError` per ketikan;
  - RV-F1 `3a6d8fb` + `41c4af0`: fokus pindah ke notice setelah `CV_SOURCE_CHANGED` (T20 F1, WCAG 2.4.3).
- Tanpa migration, tanpa perubahan RPC/SQL atau worker, tanpa dependency baru.

Hasil: 11/11 kriteria PASS.

- **Pelaksana (Fase 5):** 47 command §7 exit 0 tanpa rerun. Termasuk unit 104/962, pgTAP 15/1290, m4 integration 17, E2E m4 1, cv-freshness 11, dan semua suite domain T02–T22, M2, dan M3.
- **Reviewer pada `f10e6ac` (sudah memuat T23):**
  - lint, typecheck, build, `worker:check` (9 job), `db:lint`, dan `git diff --check` exit 0;
  - unit 113/1035, pgTAP 17/1439, `test:pdf` 46, migration 33/33;
  - `test:integration:m4` 17/17, `test:e2e:m4` 1/1 dua kali (list dan html), `test:e2e:activity` 1/1;
  - `test:e2e:cv-freshness` 10/11 lalu 11/11 saat diulang. Kegagalannya bertepatan dengan E2E T23 dari sesi lain yang menjalankan `next build` di checkout yang sama (R3).
- Reviewer membuka sembilan screenshot journey, termasuk halaman PDF yang dirender.

Temuan: tidak ada P0–P2 terbuka. P3:

- dari pelaksana: T20 F2/F3/F4/F6, T21 N2–N8, T22 N1–N3/N5/N7/N8, N-M4-1, N-M4-2, E-1, E-2;
- dari reviewer:
  - R1: langkah S13/S14 journey memakai fokus programatik, bukan traversal Tab;
  - R2: ketertelusuran commit RV-F1;
  - R3: dua config Playwright `next build` jangan dijalankan bersamaan dari satu checkout.
- T22 N6 (keyboard Retry/Regenerate/Download) tertutup.

Belum dijalankan: `test:e2e` gabungan, `test:ai:live`, stres race berskala, p95 (T24), staging/production. Reviewer tidak mengulang suite domain §7 selain yang tercantum di atas. Bukti lokal saja; bukan bukti production.

Berikutnya: **T24 Instrumentation dan performance**. T23 sudah DONE. Follow-up P3 tidak memblokir.

## T22 — Saved preview dan PDF QA, acceptance lokal — 8 Oktober 2026

Status T22: **DONE** (acceptance lokal) — seluruh 18 poin acceptance §1 terbukti lokal.

- Pelaksana: Claude Sonnet 5.5 (Fase 0–7). Gate review Claude (Opus) pada HEAD `d68ad3e` menemukan satu P2 dan delapan P3 (N1–N8). P2 itu adalah RV1: entry yang lebih tinggi dari satu halaman dipindah utuh, sehingga halaman sebelumnya kosong; pada CV tanpa summary, halaman 1 hanya berisi nama.
- RV1 diperbaiki reviewer di `369b016` atas instruksi pengguna. Review ulang lulus tanpa P0–P2, tetapi tidak independen penuh; perbaikan ditopang test yang terbukti gagal tanpa perbaikan dan uji mutasi.
- Fase 8 ditulis reviewer.
- Dependensi T21, T20, T19, T05 **DONE**; Gate M3 PASSED.
- Rujukan: R10, F07 langkah 4–6, S14, DB §5.

[Rencana](verification/T22-implementation-plan.md), [bukti](verification/T22-saved-preview-pdf-qa.md), [gate review dan remediasi](verification/T22-review-remediation-plan.md), [decision 0028](decisions/0028-t22-saved-preview-pdf-qa.md), [screenshot](verification/T22-screenshots/), receipt [Fase 0](verification/T22-phase0-baseline.md)–[7](verification/T22-phase7-regression.md), [7b](verification/T22-phase7b-remediation.md).

Yang selesai:

- **S14 `/cv/preview`.** Halaman hanya membaca revision CV tersimpan (`getCv` tanpa `ensure`, readiness, lima export terakhir). Isinya:
  - *Saved revision N*, bahasa CV, dan daftar blocker dengan tautan ke S13 (`#cv-item-<id>`, `#cv-review`, `#cv-profile` baru);
  - satu aksi utama eksplisit, dengan `expected_revision` yang ditampilkan dan idempotency key per klik;
  - status yang di-polling (`GET /api/cv/exports/[id]`, jeda 1–30 detik, live region, fokus) dan riwayat dengan *Earlier revision*;
  - preview HTML tersimpan.

  Konflik dua tab memunculkan notice + *Reload* tanpa export.
- **Aturan aksi.** `src/domain/cv/export-view.ts`: *Retry* hanya untuk export gagal retriable dari revision tersimpan dengan attempt < 3. Selain itu *Regenerate* yang melewati readiness, atau *Open CV builder* untuk kode permanen.
- **Halaman PDF nyata.** pdf.js browser (worker terbundel, tanpa eval) menggambar PDF dari signed URL `inline` ke canvas berlabel dengan *Previous*/*Next* dan *Page n of N*. Gagal memuat menampilkan *Try again* tanpa memblokir *Download PDF*.
- **Unduhan.** Adapter storage diperluas secara aditif (`disposition`, `filename` generik). Nama unduhan `WorkPulse-CV-<YYYY-MM-DD>.pdf` (UTC); URL 300 detik dibuat saat klik.
- **Tautan S13.** *Preview and export* nonaktif dengan alasan terlihat selama ada perubahan yang belum disimpan.
- **Template cetak** (hanya aturan break):
  - `overflow-wrap: anywhere`: token panjang tidak lagi menyusutkan seluruh PDF;
  - `entry-flow` (RV1): entry yang taksiran tinggi minimumnya > satu halaman boleh terbelah di antara child, sedangkan kepala entry tetap bersama child pertama.
- **QA PDF nyata (`tests/pdf/`).** Ekstraksi cocok dengan model, A4/margin, font tidak diskalakan, sapuan 60 varian page break, celah halaman, sapuan kepala 36 varian, dan Unicode, semuanya dengan renderer Chromium nyata.

File berubah:

- Route: `src/app/(workspace)/cv/preview/{page,loading}.tsx`, `src/app/api/cv/exports/[id]/route.ts`.
- Domain dan state: `src/domain/cv/{export-view,contracts}.ts`, `src/domain/routes/safe-return.ts`.
- Komponen CV: `src/features/cv/{cv-export-page,cv-pdf-pages,cv-export-page-state,pdfjs-build.d}.ts(x)`.
- Fitur CV lain: `src/features/cv/{export-service,actions,cv-builder,cv-builder-state,cv-preview,cv-panels}.ts(x)`.
- Server: `src/server/storage/{adapter,supabase-storage-adapter,private-storage-service}.ts` (aditif), `src/server/export/cv-print-template.ts`.
- UI bersama: `src/i18n/messages.ts`, `src/app/globals.css`.
- Test unit: lima file baru (`cv-export-view`, `cv-export-page-state`, `cv-export-page-ui`, `cv-export-status-route`, `storage-download-options`), plus perluasan `cv-export-{service,actions,i18n}` dan `cv-print-template`.
- Test lain: integration `cv-export-preview.test.ts`; QA `tests/pdf/{fixtures,pdf-layout,cv-pdf-layout.test}.ts` + `vitest.pdf.config.ts`; E2E `cv-export.spec.ts` + `helpers/export-worker.ts` + `playwright.cv-export.config.ts` (port 3014).
- Konfigurasi dan dokumen: `package.json` (`test:pdf`, `test:e2e:cv-export`, file baru di `test:integration:cv-export`), README, screenshot, decision, dan dokumen verifikasi.

Migration dan keputusan: tanpa migration (parity 31/31). RPC, SQL, dan worker T18–T21 tidak diubah. Decision 0028 mencatat enam keputusan produk §2.4 yang disetujui pengguna 6 Oktober 2026, aturan Retry/Regenerate, perluasan storage aditif, aturan break template beserta buktinya, batas searchability Unicode, dan P3 yang diterima.

Checks (hasil aktual):

- **Reviewer, setelah RV1 (`369b016`):**
  - lint, typecheck, build, dan `worker:check` exit 0;
  - unit **103/956**, `test:pdf` **46**, `test:integration:cv-export` **35**, `test:e2e:cv-export` **12**;
  - `git diff --check` bersih;
  - bukti RED RV1 di `93174e8`: `test:pdf` 9 gagal.
- **Reviewer, pada `d68ad3e`:**
  - pgTAP 15/1290, `db:lint` bersih, migration 31/31;
  - integration storage 1, evidence 14, cv-freshness 11, cv-builder 7;
  - E2E cv 8, cv-freshness 10, evidence 8, m2 1, m3 2;
  - diff `supabase`, `workers`, dan lockfile kosong; `console.` 0.
- **Pelaksana (Fase 7):** 17 suite integration (187 test) dan 16 suite E2E (80 test) exit 0, kecuali flaky bawaan `activity-ui.spec.ts:356` (lulus 3 dari 5 percobaan ulang).

Belum dijalankan:

- `test:e2e` gabungan dan `test:ai:live` (T22 tanpa AI).
- p95 render (T24) dan staging/production.
- Setelah RV1 (hanya template dan test PDF), suite domain lain tidak diulang; untuk suite itu berlaku hasil pelaksana Fase 7 dan reviewer pada `d68ad3e`.

Risiko/batas: P3 terbuka (detail di decision 0028):

- N1: copy *failed* ganda.
- N2: satu canvas untuk halaman aktif.
- N3: E2E menulis ulang screenshot yang di-track.
- N4: Retry tanpa cek readiness (T23).
- N5: tiga query paralel di S14.
- N6: Retry/Regenerate/Download belum diuji dengan keyboard.
- N7: flaky `activity-ui`.
- N8: kolom preview sticky.

Batas Unicode Han/Arab/Devanagari tercatat (0027 N4). Bukti lokal saja; bukan bukti production.

Berikutnya: **Gate M4 (integration review CV export)**. Isinya:

- F07 end-to-end;
- snapshot, provenance, dan override terjaga dari S13 sampai PDF;
- PDF dapat dibaca dan dicari;
- fixture layout lulus.

Rencana `M4-gate-review-plan.md` belum ditulis. Setelah itu: T23 Account deletion dan retention.

## T21 — Immutable export backend, acceptance lokal — 6 Oktober 2026

Status T21: **DONE** (acceptance lokal) — seluruh 19 poin acceptance §1 terbukti lokal.

- Pelaksana: Claude Sonnet 5.5 (Fase 0–7). Gate review Claude (Opus) pada HEAD `c0f5d41` menemukan satu P2 (RV1: cek nama di worker menolak PDF sah bernama Han/Arab/Ibrani/Devanagari) dan delapan P3 (N1–N8).
- RV1 dan N1 diperbaiki reviewer di `663ec9d` atas instruksi pengguna. Review ulang lulus tanpa P0–P2, tetapi tidak independen penuh; ditopang test yang terbukti gagal tanpa perbaikan.
- Fase 8 ditulis reviewer.
- Dependensi T20, T19, T18, T05, T13, T15 **DONE**; Gate M3 PASSED.
- Rujukan: R10, F07 langkah 3–6, S14 (batas T22), DB §4/§5/§6.

[Rencana](verification/T21-implementation-plan.md), [bukti](verification/T21-cv-export-backend.md), [gate review dan remediasi](verification/T21-review-remediation-plan.md), [decision 0027](decisions/0027-t21-cv-export-backend.md), [runbook renderer PDF](verification/T21-pdf-renderer-runbook.md), receipt [Fase 0](verification/T21-phase0-baseline.md)–[7](verification/T21-phase7-regression.md), [7b](verification/T21-phase7b-remediation.md).

Yang selesai:

- **Readiness.** Satu definisi kesiapan `internal.cv_export_blockers`, memakai `cv_item_state`/`cv_profile_state` T20. Kodenya `NAME_REQUIRED`, `CONTENT_REQUIRED`, `ITEM_CHANGED`/`ITEM_DELETED`/`ITEM_UNCONFIRMED` (dengan `item_id`), dan `PROFILE_CHANGED`; `kept` lolos. Dipakai `get_cv_export_readiness` dan `request_cv_export`.
- **Request.** `request_cv_export` berjalan dalam satu transaksi: profil → dokumen → idempotency → revision → sumber `for share` kanonik → blocker → dedup → insert snapshot immutable `cv-export.v1` (data CV tersimpan, tanpa field privat). Satu export aktif per CV; key sama dengan revision lain → `IDEMPOTENCY_KEY_REUSED`.
- **Job.** Durable job dengan claim atomik, lease 120 detik, token per attempt, dan CAS complete/fail. Lease lewat → `EXPORT_TIMEOUT`. Retry eksplisit snapshot sama, maksimal tiga attempt; kode permanen tidak bisa di-retry. Trigger `CV_EXPORT_IMMUTABLE` menjaga snapshot.
- **Worker.** Pass `cv-export` dan `export-cleanup` hanya membaca snapshot. Template `single_column_v1` (escape, tanpa script/resource/hyperlink/evidence) dirender oleh `GotenbergPdfRenderer` di container terisolasi `workpulse-t21-pdf`; mode default `unavailable`, fake hanya dev/test. Output diverifikasi: `%PDF-`, ≤ 10 MiB, 1–20 halaman, dan nama tampak lewat parser thread `pdf-export`, dengan aturan aksara RV1. Objek disimpan di `<user>/export/<token>`.
- **Retensi dan unduhan.** Retensi 24 jam memakai `expire_cv_exports` + storage job kategori `export` + `reconcile_orphan_export_objects`. Unduhan hanya untuk pemilik, signed URL 300 detik.
- **Aplikasi.** Service `export-service.ts` dan tiga server action (tanpa UI), kode error dan i18n en/id `cv.export.*`.

File berubah:

- Database: migration `20261005090000_t21_cv_export_backend.sql`, `cv_export.test.sql`, `database.types.ts`.
- Domain dan server: `src/domain/cv/{contracts,export}.ts`, `src/server/export/{cv-print-template,pdf-renderer}.ts`, `src/server/documents/{parse-in-thread,parser-thread,pdf-text}.ts` (aditif).
- Fitur dan i18n: `src/features/cv/{export-service,cv-errors,actions}.ts`, `src/i18n/messages.ts`.
- Worker: `workers/{export-worker,supabase-export-gateway,run,bootstrap}.ts`.
- Test unit: sembilan file baru (`cv-export-{domain,service,actions,i18n}`, `cv-print-template`, `pdf-renderer`, `export-worker`, `export-pdf-verify`, `export-name-match`), plus perluasan `cv-contracts`, `cv-fixtures`, `worker-bootstrap`.
- Test integration: `tests/integration/cv-export{,-renderer-real}.test.ts` dan `cv-export-support.ts`.
- Konfigurasi: `package.json` (`test:integration:cv-export`), `.env.example`.
- Dokumen: README, decision, runbook, dan dokumen verifikasi.

Migration dan keputusan: `20261005090000_t21_cv_export_backend.sql` (forward-only, parity 31/31, 22 fungsi bernama baru, tanpa perubahan fungsi T18–T20 atau grant `cv_exports`, tanpa reset). Decision 0027 mencatat lima keputusan produk §2.4 yang disetujui pengguna 6 Oktober 2026, dedup setelah validasi, jenis parser `pdf-export`, aturan cek nama RV1, dan P3 yang diterima.

Checks (hasil aktual):

- **Reviewer:**
  - Gate dasar: lint, typecheck, build, `worker:check` exit 0. Unit 97/836 di `c0f5d41` → **98/845** setelah remediasi. pgTAP 15/1290. `db:lint` bersih, types tanpa drift, migration 31/31, `git diff --check 5ebf1b2..HEAD` bersih.
  - Integration: cv-export 23 → **27** setelah remediasi; cv-freshness 11, cv-builder 7, cv 10, achievements 5, projects 7, import 21, import-commit 11, m3 7.
  - E2E: m2 1, m3 2, cv 8, cv-freshness 10.
  - Probe nama dengan Chromium nyata (22 nama) dan probe skill/certification.
- **Pelaksana (Fase 7):** 17 suite integration (175 test) dan 15 suite E2E (68 test) exit 0, tanpa flaky.

Belum dijalankan: `test:e2e` gabungan, `test:ai:live` (T21 tanpa AI), stres race berskala (pelaksana menjalankan 40 putaran), p95 render (T24), QA PDF visual dan `tests/pdf/` (T22), staging/production. Reviewer tidak mengulang integration/E2E domain yang tidak disentuh; untuk suite itu berlaku hasil pelaksana Fase 7.

Risiko/batas: P3 terbuka (detail di decision 0027):

- N2: retry snapshot lama dapat mencetak sumber yang sudah dihapus; snapshot tidak dipurge.
- N3: pemilik dapat membaca kolom snapshot/key miliknya lewat PostgREST; bucket tertutup untuk browser.
- N4: teks PDF Han/Arab/Ibrani/Devanagari kurang searchable.
- N5: rute LibreOffice di container renderer masih terbuka.
- N6: export yang dipakai ulang bisa hampir kedaluwarsa.
- N7: biaya reconcile.
- N8: trim NBSP berbeda antara SQL dan TS.

Race diuji dua koneksi nyata, 5 skenario × 3 putaran. Renderer adalah container lokal. Bukan bukti production.

Berikutnya: **T22 Preview dan PDF QA**.

- S14 `/cv/preview` memakai `getReadiness`, `listExports`, action request/retry/download, dan `buildExportRenderModel`.
- Blocker ditautkan ke `/cv#cv-review` atau `#cv-item-<id>`.
- *Retry* hanya untuk revision saat ini, selain itu *Regenerate* (N2, N6).
- Polling status dan nama file unduhan.
- QA visual/Unicode PDF di `tests/pdf/` (N4).

[Handoff T22 single-agent](verification/T22-implementation-plan.md) tersedia (6 Oktober 2026; eksekutor Claude Sonnet 5.5). Enam keputusan §2.4 disetujui pengguna (6 Oktober 2026). T22 kini **DONE** (lihat entry 8 Oktober 2026).

## T20 — CV freshness dan deletion, acceptance lokal — 3 Oktober 2026

Status T20: **DONE** (acceptance lokal) — seluruh 18 poin acceptance §1 terbukti lokal. Pelaksana Claude Sonnet 5.5 (Fase 0–6); gate review Claude (Opus) pada HEAD `8b1d4e9` tanpa temuan P0–P2 dan tujuh P3 (F1–F7, follow-up/diterima); Fase 7 ditulis reviewer. Dependensi T19, T18, T12, T03, T08, T09, T16 **DONE**; Gate M3 PASSED. Rujukan: R03, R09, F03, F07 langkah 5, S04, S13, DB §2/§5/§6.
[Rencana](verification/T20-implementation-plan.md), [bukti](verification/T20-cv-freshness-deletion.md), [gate review](verification/T20-gate-review.md), [decision 0026](decisions/0026-t20-cv-freshness-deletion.md), receipt [Fase 0](verification/T20-phase0-baseline.md)–[6](verification/T20-phase6-browser-regression.md).

Yang selesai:

- Freshness dihitung saat dibaca: `internal.cv_item_state` (deleted > unconfirmed > fresh > kept > changed; revision naik tanpa perubahan tampilan = fresh) dan `internal.cv_profile_state` (tujuh field tampilan) sebagai satu definisi untuk T21. Edit sumber tidak menulis `cv_items`/`cv_documents`; RPC update sumber tidak diubah.
- RPC `get_cv_freshness`, `get_cv_review_summary`, dan `resolve_cv_freshness` (keep/refresh/replace dalam satu transaksi dan satu revision; refresh tidak menyentuh override; keep terikat revision live; parent baru ditambahkan saat konteks achievement berubah). Kode baru `CV_SOURCE_CHANGED`, `CV_RESOLUTION_INVALID`.
- Jalur delete sumber (`delete_experience`, `delete_project`, `delete_achievement`, `internal.delete_foundation_record`) mengunci CV lebih dulu lewat `internal.cv_lock_for_source_change` dan menaikkan revision CV dalam transaksi delete bila item terdampak; `select_cv_source` mengunci parent sebelum achievement. Nilai kembali dan kode error lama identik.
- Domain `src/domain/cv/freshness.ts`, service `getFreshness`/`resolveFreshness`, `resolveCvFreshnessAction` (revalidate `/cv` dan `/dashboard`).
- UI S13: badge teks per state, ringkasan `#cv-review`, panel *Review change* (Saved on CV vs Current source), *Refresh from source*/*Keep saved wording*/*Keep my wording*/*Replace from source*, *Refresh all items without manual wording*, aksi nonaktif selama wording target belum disimpan, reload saat `CV_SOURCE_CHANGED`. Dashboard S04: dua check terpisah (item perlu review, achievement confirmed belum di CV).

File berubah: migration `20261004090000_t20_cv_freshness_deletion.sql`, `cv_freshness.test.sql` (+ penyesuaian `cv_selection.test.sql`), `database.types.ts`, `src/domain/cv/{contracts,freshness}.ts`, `src/domain/dashboard/{contracts,links}.ts`, `src/features/cv/{cv-service,cv-errors,actions,cv-builder,cv-builder-state,cv-section,cv-panels,cv-review}.ts(x)`, `src/features/dashboard/{dashboard-service.ts,dashboard-view.tsx}`, `src/app/(workspace)/cv/page.tsx`, `src/app/globals.css`, `src/i18n/messages.ts`, unit (`cv-freshness`, `dashboard-view` baru; enam diperluas), `tests/integration/cv-freshness.test.ts` (+ penyesuaian `cv-selection.test.ts`), `tests/e2e/cv-freshness.spec.ts` (+ penyesuaian `m2-manual-journey.spec.ts`), `playwright.cv-freshness.config.ts` (port 3013), `package.json` (2 script), README, screenshot dan dokumen.

Migration dan keputusan: `20261004090000_t20_cv_freshness_deletion.sql` (forward-only, tanpa tabel/kolom baru, tanpa reset, parity 30/30); decision 0026 (enam keputusan produk §2.4 disetujui pengguna 2 Oktober 2026; protokol lock profil → dokumen → item → sumber kanonik experience → project → achievement → education → skill → certification). Tiga suite lama disesuaikan sebagai konsekuensi keputusan yang disetujui, tanpa pelemahan (gate F5).

Checks (hasil aktual, reviewer pada `8b1d4e9`): lint, typecheck, build, `worker:check`, `db:lint`, `db:types` (tanpa diff), `git diff --check` exit 0; unit 89/706; pgTAP 14/1115; migration 30/30; `supabase db diff --local` dari nol tanpa perubahan; integration cv-freshness 11, cv-builder 7, cv 10, achievements 5, projects 7, activity 6, dashboard 4, import-commit 11, import-review 6, import 21, m2 8, m3 7, ai 13, ai-review 21, evidence 14, storage 1; E2E cv-freshness 10 (dua run), cv 8, achievements 4, projects 1, dashboard 1, auth 1, ui 1, activity 1, import 7, import-review 10, ai 2, ai-review 11, evidence 8, m2 1, m3 2. Tanpa flaky.

Belum dijalankan: `test:e2e` gabungan, `test:ai:live` (T20 tanpa AI), stres race berskala, pengukuran performa freshness (T24), staging/production.

Risiko/batas: P3 terbuka — F1 fokus hilang setelah `CV_SOURCE_CHANGED`, F2 tabel review kurang terbaca di 360 px, F3 copy unconfirmed/`parentAdded`, F4 assertion ganda di spec M2, F6 biaya baca freshness per item. Race diuji dua session nyata ×3 putaran pada satu proses Node. Bukan bukti production.

Berikutnya: **T21 Export backend** (validasi export memakai `internal.cv_item_state`/`cv_profile_state` di bawah lock dengan urutan decision 0026; `changed`/`deleted`/`unconfirmed`/profil `changed` memblokir, `kept` lolos; snapshot immutable dan enqueue dalam satu transaksi), lalu T22 S14/PDF. [Handoff T21 single-agent](verification/T21-implementation-plan.md) tersedia (6 Oktober 2026; eksekutor Claude Sonnet 5.5); lima keputusan §2.4 disetujui pengguna (6 Oktober 2026). T21 tetap **TODO**.

## T19 — CV builder dan overrides, acceptance lokal — 1 Oktober 2026

Status T19: **DONE** (acceptance lokal) — seluruh acceptance §1 terbukti lokal. Gate review Claude (Opus) pada HEAD `03207fb` tanpa temuan P0–P2 dan tujuh P3; F1–F7 diperbaiki reviewer di `58d1f25` atas instruksi pengguna (review ulang tidak independen penuh). Dependensi T18, T04, T08, T09, T12 **DONE**; Gate M3 PASSED. Rujukan: R09, F07 langkah 1–2, F03, S13, DB §5/§6.
[Rencana](verification/T19-implementation-plan.md), [bukti](verification/T19-cv-builder-overrides.md), [gate review](verification/T19-gate-review.md), [decision 0025](decisions/0025-t19-cv-builder-overrides.md), receipt [Fase 0](verification/T19-phase0-baseline.md)–[5](verification/T19-phase5-integration-browser-regression.md).

Yang selesai:

- RPC `save_cv_edits` (judul, summary, `profile_snapshot.display_overrides`, `override_text` per item) dalam satu transaksi dan satu kenaikan revision; no-op tanpa write; `CV_OVERRIDE_UNSUPPORTED` untuk skill/certification; snapshot sumber dan record canonical tidak pernah ditulis.
- Domain `src/domain/cv/{labels,resolve,preview,draft}.ts`: label/tanggal locale CV (UTC, tanpa placeholder), nilai efektif override, `buildCvPreviewModel` (basis T21/T22), draft/rekonsiliasi konflik/move.
- Service `saveEdits`, `saveCvEditsAction`, correlation ID tunggal per action (menutup T18 F2).
- UI S13 `/cv`: selection pool per section, parent otomatis, move aksesibel, locale CV, editor profil/summary/wording, Save eksplisit, panel konflik *Keep mine*/*Use saved*, dialog hapus parent, preview hanya dari data tersimpan, state loading/empty/error/unsaved/manual/deleted; tautan *Add to CV* dari detail achievement confirmed.
- Perbaikan P3 gate: whitespace (F1), revoke grant helper internal (F2), aturan state editor sebagai modul murni teruji `cv-builder-state.ts` (F3), keterangan "On the CV under …" di pool achievements (F4), correlation ID untuk error klien (F5), notice wording yang dibuang karena item dihapus di sesi lain (F6), verifikasi apply migration dari nol (F7).

File berubah: 2 migration, `cv_builder.test.sql`, `database.types.ts`, `src/domain/cv/{contracts,labels,resolve,preview,draft}.ts`, `src/features/cv/{cv-service,cv-errors,actions,cv-view,cv-builder-state,cv-builder,cv-section,cv-panels,cv-preview}.ts(x)`, `src/app/(workspace)/cv/{page,loading}.tsx`, `src/features/achievement/achievement-detail.tsx`, `src/app/globals.css`, `src/i18n/messages.ts`, 6 test unit baru (`cv-labels`, `cv-resolve`, `cv-preview`, `cv-draft`, `cv-builder-ui`, `cv-builder-state`) + `cv-fixtures.ts`, 3 diperluas (`cv-contracts`, `cv-service`, `cv-actions`), `tests/integration/cv-builder.test.ts`, `tests/e2e/cv-builder.spec.ts`, `playwright.cv.config.ts`, `package.json` (2 script), screenshot dan dokumen.

Migration dan keputusan: `20261003090000_t19_cv_builder_overrides.sql`, `20261003100000_t19_cv_override_helper_grants.sql` (forward-only, tanpa reset, parity 29/29); decision 0025 (override terbatas, CV kosong tanpa auto-selection, override profil di `display_overrides`, preview dari saved — disetujui pengguna 30 September 2026; `display_name` 80 mengikuti profil).

Checks (hasil aktual): gate `03207fb` — lint, typecheck, build, `worker:check`, `db:lint` exit 0; `git diff --check` exit 2 (F1); unit 86/626; pgTAP 13/978; integration cv-builder 7, cv 10, achievements 5, projects 7, activity 6, dashboard 4, import-commit 11, import-review 6, import 21, m2 8, m3 7, ai 13, ai-review 21, evidence 14, storage 1; E2E cv 7, achievements 4, projects 1, dashboard 1, auth 1, ui 1, activity 1, import 7, import-review 10, ai 2, ai-review 11, evidence 8, m2 1, m3 2. Setelah `58d1f25` — lint, typecheck, build, `git diff --check`, `db:lint`, `db:types` exit 0; unit 87/635; pgTAP 13/979; migration 29/29; `supabase db diff --local` tanpa perubahan; integration cv-builder 7, cv 10; E2E cv 8, achievements 4, m2 1, m3 2.

Belum dijalankan: `test:e2e` gabungan, `test:ai:live`, stres race berskala; setelah `58d1f25` suite di luar CV/achievements/M2/M3 tidak diulang (perubahan terbatas pada S13, domain draft, i18n, grant helper).

Risiko/batas: test komponen tanpa DOM (interaksi via E2E); flaky bawaan `activity-ui.spec.ts:356` pada run pertama pelaksana; race dua session satu proses Node. Bukan bukti production.

Berikutnya: **T20 CV freshness dan deletion** (state changed/unconfirmed, Keep/Refresh/Replace, invalidasi revision CV saat sumber berubah, profile freshness), lalu T21/T22 export. [Handoff T20 single-agent](verification/T20-implementation-plan.md) tersedia (2 Oktober 2026); enam keputusan §2.4 disetujui pengguna (2 Oktober 2026). T20 kini **DONE** (lihat entry 3 Oktober 2026).

## T18 — CV schema dan selection, acceptance lokal — 30 September 2026

Status T18: **DONE** (acceptance lokal) — seluruh acceptance §1 terbukti lokal. Gate review Claude (Opus) pada HEAD `1a56484` tanpa temuan P0–P2 dan tiga P3. Dependensi T09, T03, T08, T16, T17 **DONE**; Gate M3 PASSED. Rujukan: R09, F07 langkah 1–2, F03, S13 (backend), DB §1/§5/§6.
[Rencana](verification/T18-implementation-plan.md), [bukti](verification/T18-cv-schema-selection.md), [gate review](verification/T18-gate-review.md), [decision 0024](decisions/0024-t18-cv-schema-selection.md), receipt [Fase 0](verification/T18-phase0-baseline.md)–[4](verification/T18-phase4-integration-regression.md).

Yang selesai:

- Migration `20261002090000_t18_cv_schema_selection.sql` (forward-only, tanpa reset, parity 27/27): `cv_documents` (`UNIQUE(user_id)`), `cv_items` (composite FK sumber `on delete set null`, unique per tipe, posisi deferrable), `cv_exports` (struktur saja), RLS select own tanpa grant write, `internal.cv_source_snapshot`, dan RPC `ensure_cv_document`, `select_cv_source`, `remove_cv_item`, `reorder_cv_section`, `update_cv_layout`.
- Domain `src/domain/cv/` (contracts, aturan parent, `buildCvOutline`), service `cv-service.ts`, pemetaan error, dan server action (belum dirender; `/cv` tetap `WorkspaceUnavailable` sampai T19).
- Confirm achievement tidak memasukkannya ke CV; hapus sumber lama tetap berhasil dan item menjadi `source_deleted` dengan snapshot utuh.

File berubah: 1 migration, `cv_selection.test.sql`, `database.types.ts`, `src/domain/cv/{contracts,selection,outline}.ts`, `src/features/cv/{cv-service,cv-errors,actions}.ts`, `src/i18n/messages.ts`, 5 test unit, `tests/integration/cv-selection.test.ts`, `package.json` (script `test:integration:cv`), dokumen.

Migration dan keputusan: satu migration; decision 0024 (parent wajib, duplikat = error, safety net hapus sumber, `cv_exports` struktur saja disetujui pengguna).

Checks (hasil aktual): lint, typecheck, build, `worker:check`, `db:lint`, `git diff --check` exit 0; unit 81 file / 575; pgTAP 12 file / 909; integration cv 10, achievements 5, projects 7, activity 6, dashboard 4, import-commit 11, import-review 6, import 21, m2 8, m3 7, ai 13, ai-review 21, evidence 14, storage 1; E2E achievements 4, projects 1, dashboard 1, auth 1, ui 1, activity 1, import 7, import-review 10, ai 2, ai-review 11, evidence 8, m2 1, m3 2. Reviewer mengulang lint, typecheck, unit, build, `worker:check`, pgTAP, `db:lint`, integration cv/achievements/projects/import-commit/m2/m3, dan E2E m2/m3/achievements/activity dengan hasil sama.

Belum dijalankan: `test:e2e` gabungan, `test:ai:live`; suite lain di luar daftar ulang reviewer hanya bersandar pada receipt pelaksana.

Risiko/batas: `test:e2e:activity` gagal sekali pada run pertama pelaksana (lulus saat diulang, penyebab tidak terkonfirmasi). Race diuji dua session tanpa stres berskala. Bukan bukti production. P3: F1 flaky, F2 correlation ID di `actions.ts` (T19), F3 race tidak deterministik.

Berikutnya: **T19 CV builder dan overrides** (UI S13, override wording, tombol *Add to CV*); freshness di T20, export di T21/T22.

## Gate M3 — Assisted entry, integration review — 30 September 2026

Status Gate M3: **PASSED** (acceptance lokal). Verdict awal pada HEAD `42bab36` adalah BELUM LULUS karena satu P2 (RV1). RV1 diperbaiki di `1da020a` atas persetujuan pengguna, lalu checks remediasi diulang dan semuanya exit 0 (unit 76/501, `test:integration:m3` 7/7, `test:e2e:import` 7/7, `test:e2e:m3` 2/2, lint, typecheck, build, `git diff --check`). Reviewer: Claude (Opus); review ulang tidak sepenuhnya independen. Kalimat gate: F01 import dan F02 assisted bersama malformed file, retry, consent withdrawal, AI unavailable, stale result. Dependensi T13–T17 **DONE**.
[Laporan gate](verification/M3-gate-review.md), [rencana remediasi](verification/M3-review-remediation-plan.md).

Yang dikerjakan: test lintas alur `tests/integration/m3-assisted-entry.test.ts` (7/7, script `test:integration:m3`) dan journey browser `tests/e2e/m3-assisted-journey.spec.ts` (2/2, script `test:e2e:m3`, `playwright.m3.config.ts` port 3011). Tanpa perubahan kode produk, tanpa migration.

Hasil: 9 dari 10 kriteria PASS. Regresi penuh exit 0: lint, typecheck, unit 76/500, pgTAP 11/779, `db:lint`, `worker:check`, build, semua integration (m3 7, import 21, import-commit 11, import-review 6, ai 13, ai-review 21, activity 6, achievements 5, projects 7, dashboard 4, m2 8, storage 1, evidence 14), E2E m3 2, import 7, import-review 10, ai 2, ai-review 11, m2 1, auth 1, ui 1, activity 1, projects 1, achievements 4, dashboard 1. Pengecualian: `test:e2e:evidence` 7/8 dua kali, karena flaky bawaan `activity-ui.spec.ts:356` (N4, race hydration di test).

Temuan: **RV1 (P2, fixed `1da020a`)**. Untuk batch `CONSENT_WITHDRAWN`, S02 dulu menulis "teks tidak dikirim", padahal teks sudah diterima provider. Sekarang tampil copy en/id tersendiri (`import.failed.CONSENT_WITHDRAWN`). File berubah: `src/features/import/import-start.tsx`, `src/i18n/messages.ts`, `tests/unit/import-start-ui.test.tsx`. P3: N1 (ai-worker skip tanpa fail, tidak terjangkau), N2 (copy S06 generik), N3 (stdout `drainAiWorker`), N4 (flaky).

Belum dijalankan: smoke live `refine`/`extractImport`, stres race commit, staging/production. Bukti lokal saja.

Berikutnya: **T18 CV schema dan selection** (milestone M4). Follow-up P3 N1–N4 tidak memblokir. [Handoff T18 single-agent](verification/T18-implementation-plan.md) untuk Claude Sonnet 5.5 tersedia (30 September 2026); T18 tetap **TODO**, hanya dokumen rencana yang ditambahkan.

## T17 — Import review UI dan onboarding lengkap, acceptance lokal — 30 September 2026

Status T17: **DONE** (acceptance lokal) — seluruh acceptance §1 terbukti lokal. Gate review Claude (HEAD `58e0183`) menemukan 1 P2 (RV1: token commit menyerap revision dari tab lain) dan 9 P3; RV1, N1 dan N7 diperbaiki di `2c81c02` oleh reviewer atas instruksi pengguna, lalu review ulang tanpa P0–P2 (tidak independen penuh; ditopang test yang terbukti gagal tanpa perbaikan). Dependensi T16, T15, T04, T03, T12 **DONE**; Gate M2 PASSED. Rujukan: R02, F01, S02, S03, S04, S12, DB §4 (lewat RPC T16).
[Rencana](verification/T17-implementation-plan.md), [bukti](verification/T17-import-review-ui.md), [gate review dan remediasi](verification/T17-review-remediation-plan.md), [decision 0023](decisions/0023-t17-import-review-ui.md), receipt [Fase 0](verification/T17-phase0-baseline.md)–[5](verification/T17-phase5-browser-regression.md), [5b](verification/T17-phase5b-remediation.md).

Yang selesai:

- S03 `/imports/[id]/review` di luar workspace frame (provisional diizinkan; anonim → sign-in dengan return aman; id asing/tidak ada = not-found generik), loader session-client `import-review-view-service.ts`, route `GET /api/imports/[id]/review`, `validateImportAction`.
- View model murni `review-view.ts` (grup, field wajib, duplikat, ringkasan, blocker) dan `review-edit.ts` (draft/patch, `RevisionTracker` untuk token commit).
- UI: Create/Map/Skip tersimpan langsung dengan status persistensi, edit field lewat *Save changes*, konflik mempertahankan input lokal, confirm achievement per kandidat, onboarding (nama/locale/timezone) dalam commit, hasil dari `commit_result`, cancel, jalur manual.
- Entry point: S02 *Review candidates* dan copy *Import saved*, S02 terbuka untuk pengguna lama, dashboard kosong dan S12 *Import CV* aktif.

File berubah: `src/app/imports/[id]/review/{page,loading}.tsx`, `src/app/api/imports/[id]/review/route.ts`, `src/app/onboarding/import/page.tsx`, `src/app/globals.css`, `src/domain/import/{review-view,review-edit,commit-contracts}.ts`, `src/domain/routes/safe-return.ts`, `src/proxy.ts`, `src/features/import/{import-review,import-review-candidate,import-review-view-service,actions,http,import-start}.ts(x)`, `src/features/dashboard/dashboard-view.tsx`, `src/features/profile/profile-workspace.tsx`, `src/i18n/messages.ts`, 7 test unit baru + 2 diubah, `tests/integration/import-review-ui.test.ts`, `tests/e2e/import-review.spec.ts`, `playwright.import-review.config.ts`, helper E2E `import_partial`, 3 assertion E2E lama (disengaja), `package.json` (2 script), dokumen.

Migration dan keputusan: tanpa migration (parity 26/26). Decision 0023.

Checks (hasil aktual, lihat bukti): gate HEAD `58e0183` — lint, typecheck, build, `worker:check`, `db:lint` exit 0; unit 76/495; pgTAP 11/779; integration import-review 6, import-commit 11, import 21, achievements 5, dashboard 4, activity 6, projects 7, m2 8, ai 13, ai-review 21, evidence 14, storage 1; E2E import-review 9, import 7, dashboard 1, m2 1, auth 1, ui 1, achievements 4, ai 2, activity 1, projects 1, ai-review 11, evidence 8 (rerun; run pertama 7/8 flaky `activity-ui.spec.ts:356`). Setelah remediasi HEAD `2c81c02` — lint, typecheck, build, `worker:check` exit 0; unit 76/500; integration import-review 6, import-commit 11; E2E import-review `--repeat-each 2` 20/20, import 7, m2 1, dashboard 1; `git diff --check d4bd39f..HEAD` exit 0.

Belum dijalankan: smoke live `extractImport`, uji stres race commit, `db:test` dan regresi penuh setelah remediasi (perubahan hanya komponen S03, helper domain, copy).

Terbuka (P3): admin client tak terpakai di route GET review (N4); label error `metrics`/`experience_item_id` (N5); `ONBOARDING_INVALID` hanya notice umum (N6); nilai profil kosong dikirim `""` (N8); flaky `activity-ui.spec.ts:356` (N9); purge batch `review` yang ditinggalkan (T23); CV freshness perubahan profil lewat import (T20).

Batas: bukti lokal dengan fake AI provider, ClamAV dan Gotenberg nyata; tidak ada deployment.

Berikutnya: **Gate M3 (Assisted entry)** — integration review F01 import dan F02 assisted (malformed file, retry, consent withdrawal, AI unavailable, stale result) dalam sesi terpisah; setelah itu T18.

## T16 — Import commit transaction, acceptance lokal — 30 September 2026

Status T16: **DONE** (acceptance lokal) — seluruh acceptance §1 terbukti lokal; gate review Claude (HEAD `6a8dd06`) tanpa temuan P0–P2 (review dilakukan oleh sesi yang sama dengan pelaksana, tidak independen). Dependensi T15, T09, T02/T03, T12 **DONE**; Gate M2 PASSED. Rujukan: R02, F01, S03 (backend), S08, DB §1–§4/§6.
[Rencana](verification/T16-implementation-plan.md), [bukti](verification/T16-import-commit.md), [gate review](verification/T16-gate-review.md), [decision 0022](decisions/0022-t16-import-commit.md), receipt [Fase 0](verification/T16-phase0-baseline.md)–[4](verification/T16-phase4-provenance-regression.md).

Yang selesai:

- Migration `20261001090000_t16_import_commit.sql` (forward-only, tanpa reset, parity 26/26): `import_items.confirm_requested`, `import_batches.commit_result`, trigger target type-aware, guard item setelah commit, relaksasi `achievements_source_pair_check` untuk `origin = 'import'`, `internal.import_item_errors`, dan RPC `update_import_item`, `validate_import_batch`, `commit_import_batch` (authenticated saja, security definer).
- Commit atomik dan idempotent: lock profile → batch → item → target map; foundation dulu lalu achievement (draft, atau confirmed hanya bila `confirm_requested` dan field wajib lengkap); profil hanya field terpilih; onboarding lewat `p_onboarding`; map tidak mengubah target; excerpt achievement bertahan setelah purge.
- Server: `commit-contracts.ts`, `import-review-service.ts`, kode error baru, `updateImportItemAction`/`commitImportAction` (belum dirender; UI S03 = T17). S08 menampilkan "Imported from CV" untuk achievement import.

File berubah: 1 migration, `import_commit.test.sql` (baru), `import_staging.test.sql` (fixture), `database.types.ts`, `src/domain/import/commit-contracts.ts`, `src/features/import/{import-review-service,import-errors,actions}.ts`, `src/features/achievement/{achievement-source-card,achievement-detail}.tsx`, `src/i18n/messages.ts`, 4 test unit, `tests/integration/import-commit.test.ts`, `package.json` (script `test:integration:import-commit`), dokumen.

Checks (hasil aktual): lint, typecheck, build, `worker:check`, `db:lint`, `git diff --check` exit 0; unit 70 file / 449; pgTAP 11 file / 779; integration import-commit 11, import 21, achievements 5, dashboard 4, activity 6, projects 7, m2 8, ai 13, ai-review 21, evidence 14, storage 1; E2E achievements 4, import 7, m2 1, dashboard 1, auth 1, ui 1, activity 1, projects 1, ai 2, ai-review 11, evidence 8. Gate review mengulang sebagian (lint, typecheck, test, db:test, db:lint, worker:check, integration import-commit/import/achievements) dengan angka sama.

Perubahan test lama (bukan pelemahan): fixture "committed purge" di `import_staging.test.sql` kini menulis `committed_id` lewat flag commit dengan skill nyata (lalu dihapus); assertion tidak berubah.

Belum terbukti atau terbuka:

- Race commit hanya satu putaran per skenario (hasil serial sah, tanpa deadlock); tidak ada uji stres.
- P3: assertion pgTAP profile `skip` dan `validate` akun deleting; unique-race skill menghasilkan `IMPORT_ITEM_INVALID` dengan daftar kosong (UI T17 harus menangani); batch `review` yang ditinggalkan belum dipurge (T17/T23); CV freshness untuk perubahan profil via commit (T20).
- Smoke live `extractImport` dan `refine` serta suite scanner ClamAV penuh masih belum dijalankan.

Batas: bukti lokal dengan fake AI provider, ClamAV dan Gotenberg nyata; tidak ada deployment.

Berikutnya: **T17 Import review UI dan onboarding lengkap**.

## T15 — Import upload dan extraction staging — 29 September 2026

Status T15: **DONE** (acceptance lokal) — seluruh acceptance §1 terbukti lokal; gate review Claude (29 September 2026, HEAD `5399fba`) tanpa temuan P0–P2 setelah verifikasi ulang independen. Pelaksana dan reviewer sama-sama Claude atas permintaan pengguna. Dependensi T13 (dan T05/T10/T14) **DONE**. Rujukan: R02, F01, S02, DB §1/§3/§4/§6.
[Rencana](verification/T15-implementation-plan.md), [bukti dan tinjauan gate](verification/T15-import-staging.md), [decision 0021](decisions/0021-t15-import-staging.md), [runbook renderer](verification/T15-renderer-runbook.md), receipt [Fase 0](verification/T15-phase0-baseline.md)–[6](verification/T15-phase6-browser-regression.md).

Yang selesai:

- Migration `20260930090000_t15_import_staging.sql` (forward-only, tanpa reset, parity 25/25): `import_batches`, `import_items`, `internal.import_jobs`; `ai_jobs` kind `import` + `import_batch_id` (tepat satu target); RPC begin/finalize/cancel/retry, scan+parse queue, input/completion AI import, purge, cleanup berprefix `import`, orphan. Fungsi T13/T14 yang mengunci activity kini mengunci target job (activity atau batch).
- Upload S02 satu request: validasi signature/MIME/ukuran, object privat, idempotensi per key, peringatan hash duplikat. Consent wajib sebelum upload.
- Worker: ClamAV sebelum parsing; parser PDF (`pdfjs-dist` 6.3.289, tanpa binary native) dan DOCX di `worker_threads` terisolasi; halaman DOCX dari renderer Gotenberg/LibreOffice terisolasi; kandidat AI dibumikan ke teks (excerpt, fakta, angka, presisi tanggal) sebelum staging; achievement selalu draft; tidak ada write canonical.
- Cancel, leave-return, retry pada batch yang sama, purge terminal (24 jam; retriable 23 jam), UI S02 en/id aksesibel.

Checks (hasil aktual, HEAD `7864b69` + penyesuaian assertion M2): lint, typecheck, build exit 0; unit 66 file / 424 test; pgTAP 10 file / 668; integration import 21, ai 13, ai-review 21, activity 6, achievements 5, projects 7, dashboard 4, m2 8, evidence 14, storage 1; E2E import 7, ai-review 11, ai 2, auth 1, ui 1, activity 1, projects 1, achievements 4, dashboard 1, m2 1, evidence 8; `worker:check`, `worker:once` exit 0.

Verifikasi ulang gate review (HEAD `5399fba`, env AI harness dibersihkan): lint, typecheck, build, `worker:check`, `db:lint`, `git diff --check` exit 0; unit 66 / 424; pgTAP 10 / 668 PASS; integration import 21, ai 13, ai-review 21, evidence 14, m2 8; E2E import 7, ai-review 11, ai 2, m2 1, evidence 8 (run pertama 7/8: `activity-ui.spec.ts` T06 gagal sekali, lulus 8/8 saat diulang tanpa perubahan — flaky, bukan regresi T15).

Perubahan test lama (bukan pelemahan): `tests/e2e/m2-manual-journey.spec.ts:170` mengasersi placeholder S02 lama → kini tombol upload nonaktif sebelum ada file; contoh "kind tak dikenal" di `tests/unit/ai-worker.test.ts` diganti dari `import` ke `summarize`; `registeredJobs` worker bertambah tiga handler.

Belum terbukti atau terbuka:

- Smoke live `extractImport` ke provider nyata belum dijalankan (butuh persetujuan pengguna).
- Keputusan produk: import memakai versi consent yang sama (`ai-processing-v1`) dengan copy dialog khusus import; perlu dikonfirmasi apakah cukup.
- Batch `review` yang ditinggalkan tidak dipurge (bukan state terminal) — T17/T23.
- P3: klien dapat membuat batch `uploading` miliknya sendiri tanpa upload (kedaluwarsa 15 menit); `GET /api/imports` belum dipakai client; worker tidak memperpanjang lease sehingga scan + parse (30 s) + render DOCX (60 s) + hitung halaman (30 s) terburuk dapat melewati lease 120 s (attempt menjadi stale lalu diulang, maksimal 5, kemudian gagal retriable `IMPORT_WORKER_TIMEOUT`; tidak ada write ganda karena CAS); `activity-ui` E2E sekali flaky.
- Docker lokal sempat berhenti di tengah sesi; stack dinyalakan ulang tanpa reset. Renderer dan scanner staging belum diverifikasi.

Batas: bukti lokal dengan fake AI provider dan (untuk E2E/integration utama) fake renderer; renderer dan ClamAV nyata dibuktikan terpisah; tidak ada deployment.

Berikutnya: **T16 Import commit transaction**. [Handoff T16 single-agent](verification/T16-implementation-plan.md) untuk Claude Sonnet 5.5 tersedia (29 September 2026); T16 tetap **TODO**, hanya dokumen rencana yang ditambahkan.

## T14 — Detection, refinement dan review — 29 September 2026

Status authoritative T14: **DONE** (acceptance lokal), ditetapkan oleh pengguna setelah gate review Claude dan perbaikan satu temuan P2. Dependensi T06/T09/T13 tetap **DONE**, Gate M2 **PASSED**. Rujukan: R04, R05, F02, F03, S05, S06, S08, DB §3/§6.
[Rencana](verification/T14-implementation-plan.md), [bukti dan gate review](verification/T14-detection-review.md), [decision 0020](decisions/0020-t14-detection-review.md), receipt [Fase 0](verification/T14-phase0-baseline.md)–[5](verification/T14-phase5-browser-regression.md).

Yang selesai:

- Analisis diminta eksplisit dari S06 (Save di S05 tidak meng-enqueue). Satu job AI per revisi activity, lintas kind `detect`/`refine`, ditegakkan unique index; request ganda mengembalikan job yang sama.
- Maksimal tiga pertanyaan follow-up ditegakkan constraint tabel. Jawaban membuat revisi input baru, menambah pasangan chat bila capture chat, dan meng-enqueue `refine` bila consent masih berlaku. Skip dan dismiss tidak butuh consent dan idempoten.
- Tabel `ai_suggestion_reviews` dan RPC `answer_ai_questions`, `skip_ai_questions`, `dismiss_ai_suggestion`, `apply_ai_suggestion`. Apply hanya membuat atau menyegarkan **draft**; tidak ada auto-confirm, dan draft yang sudah diedit, Achievement confirmed/dismissed, saran stale, atau consent hilang ditolak.
- Grounding diperluas (angka dan metric harus ada di input); saran tersimpan yang gagal validasi tidak dapat di-apply.
- UI: panel analisis S06 (status jujur: queued, running, failed, stale, no potential, suggestion, suppressed, applied) dan aside saran read-only di S08. Status dibaca lewat `GET /api/ai/activities/[id]/analysis` (owner session, `no-store`).
- Perbaikan gate review (P2): `answer_ai_questions` semula mengunci job → review → activity, kebalikan `apply_ai_suggestion`, sehingga bisa deadlock (`40P01`). Migration `20260929100000_t14_answer_lock_order.sql` menyeragamkan urutan lock; test race `11d` menjaga regresi.

Migration forward-only `20260929090000_t14_ai_review.sql` dan `20260929100000_t14_answer_lock_order.sql` diterapkan tanpa reset (parity 24/24). Kontrak T13 berubah: `request_ai_analysis`/`retry_ai_job` mengembalikan `kind`, `complete_ai_job` memvalidasi pertanyaan (rinci di decision 0020).

Checks (hasil aktual):

- Setelah perbaikan P2: integration `ai-review` 21/21, `ai` 13, `activity` 6, `achievements` 5; E2E `ai-review` 11/11; pgTAP 9 file / 540 assertion; `db:lint`, `lint`, `typecheck` bersih.
- Dari Fase 5 (commit `6bc054d`, sebelum migration perbaikan): unit 57 file / 357 test, `build`, `worker:check`, integration projects/dashboard/m2, E2E ai/auth/ui/activity/projects/achievements/dashboard, `ai-review --repeat-each 2` 22/22.

Belum terbukti atau terbuka (tidak menghalangi DONE lokal, atas keputusan pengguna):

- ~~`test:e2e:m2` dan `test:e2e:evidence` gagal karena scanner ClamAV tidak berjalan.~~ Terselesaikan 29 September 2026 (tanpa perubahan kode): container ClamAV 1.5.4 (image pinned runbook T10, signature 28129) dijalankan di `127.0.0.1:13310`, env Supabase lokal dimuat ke proses. Hasil pada HEAD `507aaa5`: `test:integration:evidence` 14/14 (termasuk EICAR dan pipeline Storage→ClamAV→cleanup), `test:e2e:evidence` 8/8, `test:e2e:m2` 1/1. Kegagalan sebelumnya murni environment, bukan regresi T14.
- Smoke live `refine` pada provider nyata belum dijalankan (butuh persetujuan pengguna); perilaku model nyata terhadap `refine.prompt.v1` belum terbukti.
- Unit/build tidak dijalankan ulang penuh setelah migration perbaikan (hanya satu fungsi SQL yang berubah, tanpa kode TypeScript). Test `11d` tidak dibuktikan gagal terhadap urutan lock lama.
- Definisi `retry_ai_job` dari Fase 3 diterapkan ke DB lokal via psql; verifikasi dari database kosong sebelum environment bersama.
- P3: log hygiene diuji pada return value, bukan stdout/stderr worker atau log server Next; `mapAiErrorCode` memetakan kode tak dikenal ke `CONFLICT`; jawaban dikirim tanpa `trim()`. Dialog consent: Enter tepat setelah Escape butuh jeda ~300 ms (akar penyebab tidak dibuktikan). `supabase_vector` restart terus di lokal.

Batas: pelaksana sekaligus reviewer adalah Claude; bukti hanya dari stack lokal dengan fake provider (tanpa panggilan provider nyata untuk T14); tidak ada deployment.

Berikutnya: **T15 Import staging**.

## T13 — Durable AI jobs dan consent, acceptance lokal dan smoke live — 27 September 2026

Status authoritative T13: **DONE**. Dasarnya acceptance lokal dan smoke live pada endpoint OpenAI-compatible yang dipilih pengguna. Dependensi T05/T06 tetap **DONE**, dan Gate M2 **PASSED**. Rujukan: R05, PRD §3/§4, F02, S12, serta DB §2/§3/§6.
[Rencana](verification/T13-implementation-plan.md), [bukti dan gate review](verification/T13-ai-jobs-consent.md), [decision 0019](decisions/0019-t13-ai-jobs-consent.md), receipt [Fase 0](verification/T13-phase0-baseline.md)–[6](verification/T13-phase6-live-smoke.md).

Yang selesai:

- `public.ai_jobs` hanya bisa ditulis lewat RPC. Klaim job memakai lease 120 detik, attempt token, dan maksimal 3 attempt tanpa retry otomatis. Lease yang kedaluwarsa menjadi `AI_TIMEOUT`. Key idempotency diturunkan per revisi activity.
- Consent disimpan dengan versi dan timestamp (`ai-processing-v1`). Consent diperiksa sebelum enqueue, sebelum teks dirilis ke worker, dan sebelum hasil disimpan. Pengecekan revisi menghasilkan `STALE_INPUT` bila activity berubah. Akun yang sedang dihapus diblokir.
- Adapter OpenAI-compatible memakai `fetch` (default Chat Completions, json_schema strict; Responses dan JSON mode bisa dipilih lewat env). Ada juga fake yang dibatasi ke development/test.
- Skema hasil `detect.v1` divalidasi dengan grounding metric. Worker `ai-detect` hanya mencetak angka dan kode.
- Kartu consent S12 memakai `AiConsentDialog` bersama, dengan copy generik "penyedia AI eksternal" dalam en/id. Hasil AI **tidak** diterapkan ke Achievement; itu tugas T14.

Migration forward-only `20260928090000_t13_ai_jobs_consent.sql` diterapkan tanpa reset (parity 22/22). Types sudah diperbarui.

Checks:

- Unit 51 file / 274 test; pgTAP 8 file / 470 assertion; DB lint bersih.
- Integration: ai 13, activity 6, achievements 5, projects 7, dashboard 4, m2 8, storage 1, evidence 14 (ClamAV nyata).
- E2E: ai 2 (stabil 12/12 run), auth, ui, activity, projects, achievements 4, dashboard, evidence 8, m2 1.
- `worker:check`, build, lint, typecheck, dan diff check lulus.
- Smoke live `https://ai.sumopod.com/v1` dengan model `gpt-6-luna`: fixture sintetis en/id valid, dan satu job end-to-end melalui `node workers/run.ts --once` berakhir `succeeded`.

Temuan saat eksekusi, semuanya sudah diperbaiki:

- Worker crash karena *parameter properties* TypeScript.
- Race fokus pada dialog consent.
- Overflow email di S12 pada 360 px (bawaan T03).

Tidak ada P0–P2 yang terbuka. Follow-up P3 R1–R6 ada di laporan. Satu di antaranya perlu tindakan pengguna: tambahkan `WORKPULSE_OPENAI_BASE_URL=https://ai.sumopod.com/v1` ke `.env.ai.local`.

Batas:

- Pelaksana sekaligus reviewer adalah Claude.
- Bukti hanya dari stack lokal, ditambah satu smoke eksternal dengan data sintetis. Tidak ada deployment.
- Retensi di pemroses pihak ketiga mengikuti kebijakan pemroses tersebut, karena `store:false` hanya dikirim ke api.openai.com.

Berikutnya (saat T13 ditutup): T14 Detection, refinement dan review; sekarang **DONE** (lihat entri T14 di atas).

## Gate M2 — integration review Capture dan penggunaan manual — 27 September 2026

Verdict authoritative Gate M2: **PASSED** (acceptance lokal), ditetapkan Claude setelah verifikasi ulang
independen. T06–T12 tetap **DONE**. Rujukan: kalimat Gate M2 di `IMPLEMENTATION_PLAN.md` §5, R03–R08,
F02–F06, S04–S12. [Laporan gate](verification/M2-gate-review.md),
[handoff](verification/M2-gate-review-plan.md), receipt [Fase 0](verification/M2-gate-phase0-baseline.md)–[5](verification/M2-gate-phase5-regression.md).

Bukti baru: `tests/e2e/m2-manual-journey.spec.ts` (`pnpm test:e2e:m2`, port 3006). Satu graduate tanpa
CV/employment menjalankan note → project → derived achievement confirm tanpa metrics/evidence → evidence
privat `ready` lewat ClamAV nyata (download byte identik, URL ≤ 300 detik) → Dashboard → Timeline → deep
link canonical, sebagian keyboard-only, tanpa AI, dengan isolasi akun B dan Axe/360 dark.
`tests/integration/m2-cross-domain.test.ts` (`pnpm test:integration:m2`) berisi 8 skenario sebelum/sesudah
(delete activity/project/experience, relink, reopen, move/delete evidence, isolasi dua akun) dan mengasersi
count Dashboard = row filter link di setiap snapshot.

Temuan: satu **P1 (F1)**, yaitu create Achievement kedua di tab yang sama ditolak `IDEMPOTENCY_KEY_REUSED`
setelah create derived. Sudah diperbaiki di `107b32c` dengan key create di-scope per sumber, plus regresi di
`achievements-ui.spec.ts`. Tidak ada P0/P2. Follow-up P3 (F1-a, G1 script `evidence-lifecycle`, G4, C1–C3,
N1–N2, dan P3 bawaan T12) tercatat di laporan §4. Juga di-commit atas persetujuan pengguna:
`845375c` (Axe menunggu animasi finite; flaky T12 tidak muncul lagi).

Checks akhir (Fase 5 dan verifikasi ulang Fase 7): lint, typecheck, unit 44/203, pgTAP 7/386, DB lint,
parity 21/21 (tanpa migration baru, tanpa reset), integration activity 6, projects 7, achievements 5,
storage 1, evidence 14 (ClamAV 1.5.4/28135), evidence-lifecycle 5, dashboard 4, m2 8; E2E auth 1, ui 1,
activity 1, projects 1, achievements 4, dashboard 1, evidence 8, m2 1; worker check, build, diff check.
`SUPABASE_SECRET_KEY` hanya di env proses. Container ClamAV dihentikan/dihapus setelah Fase 7.

Batas: hanya lokal (Supabase Docker, Storage, ClamAV, worker sekali jalan). Tidak ada deployment atau
layanan eksternal. Berikutnya: **T13 Durable AI jobs dan consent**.

[Handoff T13 single-agent](verification/T13-implementation-plan.md) untuk GPT-6 Luna sudah tersedia (27 September
2026). Keputusan pengguna: provider OpenAI (Responses API via `fetch`, `store: false`), satu smoke live dengan
fixture sintetis wajib untuk DONE, dan UI T13 terbatas pada kartu consent S12 serta dialog consent bersama.
T13 tetap **TODO**; hanya dokumen rencana yang ditambahkan, tanpa perubahan kode atau hasil test.

## T12 — Dashboard dan Timeline, acceptance lokal — 26 September 2026

Status authoritative T12: **DONE** — implementasi dan acceptance lokal selesai setelah gate review
Claude. Dependensi T07, T09, dan T11 tetap **DONE**. Rujukan R03/R08, F06 (F03 untuk missing
evidence), S04/S11 dan deep link S12, Database Schema §1/§6.
[Rencana](verification/T12-implementation-plan.md), [bukti aktual](verification/T12-dashboard-timeline.md),
[decision 0018](decisions/0018-t12-dashboard-timeline.md).

Selesai: empat fungsi baca `SECURITY INVOKER` (tanpa perubahan tabel) sebagai satu predikat untuk
count dan list; filter URL `evidence=missing`, `skill`, `outcome=missing`, Timeline `type`/`project`,
dan `record` pada S12, terdaftar di reader, safe-return, service, chip/Clear; Dashboard S04 (stat,
check, recent `occurred_on`, current projects, skill distinct confirmed, empty jujur dengan Import
CV disabled, loading, error/Retry); Timeline S11 dari record canonical (grup tahun, *Date not set*,
*Present*, precision, overlap, filter, notice truncated) dengan deep link ke editor canonical; copy
en/id dan CSS token.

Migration forward-only `20260927090000_t12_dashboard_timeline.sql` diterapkan ke database lokal aktif
tanpa reset; parity 21/21 dan generated types diperbarui. Gate review tidak menemukan P0–P2; lima P3
UI/copy diperbaiki pada review (tombol Apply sekunder, label project tanpa tanggal, opsi project
tidak tersedia, affordance link check, wrap chip skill). Checks akhir: unit 44 file/203 test, pgTAP
7 file/386 assertion, integration Dashboard 4/4, Achievement 5/5, Project 7/7, Activity 6/6, E2E
Dashboard/Timeline 1/1, UI 1/1, Auth 1/1, Activity 1/1, Achievement 3/3 (satu run awal flaky pada
test konflik T09, lihat bukti), Project 1/1, worker check, typecheck, lint, DB lint, build, dan diff
check lulus. Evidence integration/E2E tidak dijalankan karena ClamAV lokal tidak aktif; T12 tidak
mengubah kode evidence. Follow-up P3 tercatat pada bukti.

Tidak ada layanan, deployment, atau resource eksternal. Berikutnya: integration review **Gate M2**
(T06–T12) sesuai §6 rencana, lalu T13 AI jobs dan consent.
[Handoff Gate M2](verification/M2-gate-review-plan.md) sudah tersedia (26 September 2026); gate tetap
**terbuka** sampai verdict Claude tercatat.

## T11 — Evidence UI dan lifecycle, acceptance lokal — 26 September 2026

Status authoritative T11: **DONE** — implementasi dan acceptance lokal selesai. Dependensi T05,
T09, dan T10 tetap **DONE**; T12 menjadi task berikutnya dan Gate M2 tetap terbuka. Rujukan R07,
F05, S06/S08/S10, Database Schema §4/§6. [Rencana](verification/T11-implementation-plan.md) dan
[bukti aktual](verification/T11-evidence-ui-lifecycle.md).

Selesai: collection list owner-scoped untuk direct evidence, move atomik `ready` Activity → derived
Achievement yang sama, reusable attachment control pada tiga detail screen, upload/scanning/polling,
retry reservation baru, authorized download, named remove, direct evidence count pada parent delete,
id/en, keyboard/focus/ARIA, 360/1440 px light/dark, serta unit/PostgreSQL/Storage/ClamAV/browser
acceptance. Project evidence tidak diwariskan atau dihitung sebagai direct Achievement evidence.

Migration forward-only `20260926100000_t11_evidence_lifecycle.sql` diterapkan ke database lokal
aktif tanpa reset; parity 20/20 dan generated types diperbarui. Checks akhir: unit 38 file/181 test,
pgTAP 6 file/348 assertion, T11 PostgreSQL 5/5, evidence backend 7/7, real scanner/Storage 7/7,
Evidence UI 1/1, authenticated Evidence API 1/1, Activity rerun 1/1, Achievement 3/3, Project 1/1,
worker check, typecheck, lint, DB lint, production build, dan diff check lulus. Rincian kegagalan
awal, rerun, warning, serta batas acceptance tercatat pada bukti T11.

Tidak ada layanan, deployment, billing, atau resource production eksternal dibuat. Container ClamAV
lokal sementara dihentikan/dihapus setelah test; Supabase lokal aktif dipertahankan. Berikutnya:
T12 Dashboard dan Timeline, dengan `missing evidence` berarti Achievement confirmed tanpa direct
`ready` evidence; Activity/Project/pending/failed/deleting tidak dihitung.
[Handoff T12 single-agent](verification/T12-implementation-plan.md) sudah tersedia untuk GPT-6 Luna
(26 September 2026). T12 tetap **TODO**; hanya dokumen rencana yang ditambahkan, tanpa perubahan kode
atau hasil test.

Sinkronisasi checkpoint T11 ke Notion sudah dicoba setelah status lokal diperbarui, tetapi konektor
menolak external write karena detail implementasi privat memerlukan otorisasi eksplisit pengguna.
Tidak ada konten Notion yang berubah; status lokal ini tetap authoritative.

## T10 — backend evidence, acceptance lokal — 26 September 2026

Status authoritative T10: **DONE** — implementasi dan acceptance lokal selesai. Atas instruksi
pengguna 26 September 2026, acceptance T10 dibatasi ke environment lokal dan tidak memakai layanan
eksternal. T05/T09 **DONE**; T11/T12 TODO, Gate M2 terbuka. Rujukan R07/F05; UI S06/S08/S10
tetap T11. [Plan T10](verification/T10-implementation-plan.md),
[bukti dan perintah](verification/T10-evidence-backend.md), [decision 0016](decisions/0016-t10-evidence-backend.md).

Selesai: reservation/quota atomik, ownership/RLS, immutable upload dan validasi bytes/MIME/hash,
ClamAV nyata, worker durable dengan lease/token/retry, expiry/orphan cleanup, deletion receipt,
ready-only download 300 detik dan penutupan bypass storage generik. File utama: src/features/evidence/,
src/app/api/evidence/, src/server/storage/, workers/, generated database types, tests, package scripts,
.env.example, README dan runbook. Empat migration forward-only 20260925100000–20260925130000;
19/19 parity. Database aktif tidak di-reset; rebuild dilakukan pada stack disposable.

Hasil aktual: unit 176/176; integration 33/33 pada aktif dan disposable; pgTAP aktif 340/340,
disposable 336/336 sebelum empat assertion tambahan; DB lint bersih; typecheck, ESLint, build dan
worker sekali jalan lulus. Browser Achievement 3/3, Activity 1/1, Project 1/1 lulus; Evidence API
1/1 lulus pada rerun terpisah setelah perbaikan fixture onboarding. Detail kegagalan awal dan
perbaikannya ada pada bukti. Ulang disposable 26 September terhalang binding port Windows 55422;
rebuild 19 migration dan suite integration sudah lulus 25 September.

Tiga coder GPT-6 Luna Max mencapai usage limit saat implementasi; integrasi dan verifikasi
dituntaskan agen utama. Astra Medium adalah setting orchestrator yang diminta, bukan klaim
pergantian model task aktif. Perubahan T07–T09 yang sudah ada dipertahankan.

Tidak ada resource, billing, migration, atau deployment eksternal yang dibuat. Render OAuth tidak
diotorisasi. Project Supabase yang sudah ada tidak disentuh. Status DONE ini membuktikan kontrak dan
operasi pada stack lokal nyata, bukan production readiness atau retention hosted. Sinkronisasi Notion
untuk perubahan DONE ini tidak dilakukan karena pengguna melarang penggunaan layanan luar.
Pada checkpoint T10, langkah berikutnya adalah T11 Evidence UI dan lifecycle pada environment lokal
dan statusnya masih TODO. [Handoff T11 single-agent](verification/T11-implementation-plan.md)
menggantikan plan multi-agent: satu GPT-6 Luna mengerjakan fase berurutan dan Claude melakukan gate
review setelah Fase 5; checkpoint setelah Fase 2 bersifat opsional.
Riwayat checkpoint sebelumnya di bawah dipertahankan.

## Remediasi review T09 — acceptance lokal — 25 September 2026

Status authoritative T09: **DONE**. Dependensi T08 tetap **DONE**; T10 tetap **TODO**; Gate M2
masih terbuka sampai task M2 berikutnya selesai. Scope dan bukti terperinci ada di
[rencana remediasi T09](verification/T09-review-remediation-plan.md) dan
[verification T09](verification/T09-manual-achievements-skills.md), dengan keputusan di
[decision 0015](decisions/0015-t09-review-remediation.md).

Lingkup remediasi: retry mempertahankan lifecycle action/input; dated cursor mencakup row NULL-date;
metrics helper unused dihapus sambil menjaga blank validation; existing Achievement redirect,
sign-in resume, dan Activity/Achievement return diperbaiki. File utama mencakup
`src/features/achievement/achievement-form.tsx`, `achievement-action-contract.ts`, `actions.ts`,
`metrics-editor.tsx`, `achievement-service.ts`, `src/domain/achievement/transition.ts`,
`metrics.ts`, `src/server/action-result.ts`, `src/app/(workspace)/achievements/new/page.tsx`,
`src/domain/routes/safe-return.ts`, dan `src/i18n/messages.ts`. Regresi mencakup unit,
Achievement/Project integration, dan browser Achievement/Auth/Activity/Project; E2E Achievement
diperbarui agar menunggu navigasi sebelum memeriksa URL. Retry intent kini dikembalikan secara aman
sebagai bagian hasil conflict server. Tidak ada schema/RPC change, migration, backfill, atau reset
database. Perintah suite lengkap dicatat pada verification T09.

| Check | Hasil aktual |
| --- | --- |
| Achievement/Project database integration | Exit 0; 5/5 dan 7/7 tests. |
| Achievement browser E2E | Exit 0; 3/3 tests. |
| Auth/Activity/Project browser E2E | Exit 0; masing-masing 1/1 test. |
| Unit | Exit 0; 32 file / 159 tests dengan binary Vitest terpasang. |
| TypeScript | Exit 0; `node node_modules/typescript/bin/tsc --noEmit --incremental false`. |
| ESLint | Exit 0; `node node_modules/eslint/bin/eslint.js . --max-warnings 0`. |
| Production build | Exit 0; `node node_modules/next/dist/bin/next build`. |
| `git diff --check` | Exit 0; tracked diff bersih, hanya warning normal konversi LF/CRLF. File T09 baru/untracked dicek tanpa temuan baru; dua spasi pada baris tanggal dipertahankan sebagai hard-break Markdown. |

Docker Desktop server 29.6.1 tersedia. Local Supabase melaporkan `imgproxy` dan `pooler` berhenti,
namun keduanya tidak dibutuhkan oleh suites di atas. Build pertama di sandbox gagal menulis `.next`
(`EPERM`); production build berhasil saat dijalankan dengan akses workspace. E2E mencatat warning
non-blocking Node `NO_COLOR` dan Next.js `destination stream closed early`, tanpa test gagal.
`pgTAP`, DB lint, migration parity, dan disposable rebuild tidak diulang karena remediasi tidak
mengubah SQL; hasil sebelumnya tetap tercatat pada bukti historis T09. Gate M2 tidak ditutup dan
T10 tidak dimulai. Catatan Docker belum tersedia di checkpoint 24 September tetap historis.

### Checkpoint perencanaan awal (historis, sebelum eksekusi remediasi)

Rencana remediasi awal hanya memeriksa kode dan memperbarui dokumen, belum mengubah implementasi atau
menjalankan test aplikasi. Pada tahap tersebut lima defect alur aktif telah dicatat dan klaim metric
blank-to-zero dikoreksi karena helper tidak memiliki pemanggil. Eksekusi dan hasil aktual dicatat
setelah checkpoint ini.

## Eksekusi T09 sebelum review — 24 September 2026

Status historis T09: **DONE sebelum review; dibuka kembali menjadi PARTIAL di atas**.
Hard gate T08 sudah **DONE** sebelum implementasi dimulai.
Jalur manual Achievement/Skills, lifecycle, source provenance, optimistic revision, dan seam
Activity/Project sudah diimplementasikan secara forward-only. Rincian acceptance dan bukti aktual ada
di [verification T09](verification/T09-manual-achievements-skills.md), decision di
[decision 0014](decisions/0014-t09-achievement-lifecycle.md), dan rencana sumber di
[T09 implementation plan](verification/T09-implementation-plan.md).

Migration `20260922100000_t09_achievements_skills.sql` dan patch forward-only
`20260922110000_t09_achievement_null_patch.sql` diterapkan ke active local stack tanpa reset.
Perubahan mencakup S07/S08, standalone/derived Achievement, draft/confirmed/dismissed/reopen,
strict metrics, distinct confirmed skill counts, factual CV-bullet fallback, source retention,
Activity/Project attach-move-detach, context propagation, dan deletion receipts. T09 tidak memulai
AI, Evidence, import, Dashboard/Timeline, CV selection/invalidation, export, PDF, atau worker jobs.

Automated local evidence lulus: unit 32 file/150 test, Achievement integration 3/3, Project 7/7,
Activity 6/6, private Storage 1/1, pgTAP 312 assertions, DB lint, 15/15 migration match, production
build, worker check, ESLint, TypeScript, Auth/UI E2E masing-masing 1/1, dan Achievement browser/Axe
1/1 termasuk viewport 360px.
Gate T09.8 juga lulus pada stack disposable terpisah: seluruh 15 migration dan seed diterapkan dari
nol, pgTAP 312/312, DB lint, Achievement 3/3, Project 7/7, Activity 6/6, Storage 1/1, Achievement
E2E 1/1, Activity browser regression 1/1, dan Project browser regression 1/1; Axe serta assertion
viewport 360px tetap lulus. Resource disposable dihentikan dengan `--no-backup` dan folder temporary
dihapus setelah bukti dicatat. Stack WorkPulse aktif diverifikasi tetap hidup dan tidak di-reset.
Hosted/production checks dan T24 performance tetap di luar scope.

## Eksekusi remediasi review T08 — 22 September 2026

Status authoritative saat ini: **DONE**. Empat defect review ditutup: completed Project
mempertahankan end date valid di service; replay create membaca receipt ledger sebelum dependency
live; `update_project` memakai lock hierarchy Experience → Project → Activity ketika context
berubah; dan candidate attach difilter di database sebelum keyset pagination.

Rencana test-first dan Definition of Done tersedia di
[T08 review remediation plan](verification/T08-review-remediation-plan.md). Eksekusi memakai
migration forward-only baru dan tidak mengubah tiga migration T08 yang sudah diterapkan. Scope tetap
T08: preservation partial date, stable idempotent replay, hierarchy lock Experience → Project →
Activity, serta candidate pagination owner-scoped. Achievement, Evidence, AI, CV, dan T09+ tetap di
luar scope.

Migration `20260921090000_t08_review_remediation.sql` diterapkan incremental ke active local stack
tanpa reset. Unit/static, active/disposable database, integration, browser, build, worker, dan
diff checks lulus; rincian angka, file, serta limitation ada di
[verification T08](verification/T08-projects-context.md) dan
[decision 0013](decisions/0013-t08-review-remediation.md). Pada checkpoint T08 tersebut T09 masih
`TODO` dan menjadi langkah berikutnya; status T09 terkini dicatat pada bagian authoritative di atas.

## Eksekusi T08 sebelum review — 21 September 2026

Status historis pada akhir implementasi awal: **DONE sebelum review; kemudian dibuka kembali untuk
remediasi**. Dependensi T01–T07 dan remediasi review T07 sudah DONE.
Setelah Docker Desktop aktif kembali, seluruh Project/Activity/Storage integration, Auth/UI/Activity/
Project browser suites, active-stack database checks, dan clean disposable migration rebuild lulus.

Scope yang selesai mencakup migration forward-only untuk Project create idempotent, revocation direct
Project INSERT, owner-scoped update/relink/delete RPC, context propagation ke Activity, Project
service/actions, cursor dan safe-return contract, route `/projects`, `/projects/new`, dan
`/projects/[id]`, linked Activity attach/detach, restored-draft revision guard, dependency preview,
dan bilingual responsive states. Achievement, Evidence, Dashboard/Timeline, AI, dan CV tetap di luar
scope. Seam T09/T11/T20 dicatat pada decision dan verification T08.

Migration yang diterapkan forward-only ke stack lokal tanpa reset database aktif:
`20260920100000_t08_projects_context.sql`, `20260920101500_t08_project_patch_compatibility.sql`,
dan `20260920102000_t08_project_create_lint.sql`. Tidak ada reset database aktif. Generated Supabase
types diperbarui untuk RPC T08. Rincian file dan trace acceptance ada di
[verification T08](verification/T08-projects-context.md) dan [decision 0012](decisions/0012-t08-project-context.md).

### Bukti aktual T08

| Check | Hasil aktual |
| --- | --- |
| `pnpm lint` | Exit 0; zero warnings setelah route/UI/test T08 ditambahkan. |
| `pnpm typecheck -- --incremental false` | Exit 0. |
| `pnpm test` | Exit 0; 31 file / 141 unit tests pada run terakhir. |
| `pnpm test:integration:projects` | Exit 0; 4/4 terhadap active stack dan 4/4 pada disposable stack. |
| `pnpm test:integration:activity` | Exit 0; 6/6 terhadap active stack dan 6/6 pada disposable stack. |
| `pnpm test:integration:storage` | Exit 0; 1/1 terhadap active stack dan 1/1 pada disposable stack. |
| `pnpm db:test` | Exit 0; 268/268 pgTAP assertions pada active stack dan 268/268 pada disposable rebuild. |
| `pnpm db:lint` | Exit 0; tidak ada error severity `error` pada fungsi/migration yang diterapkan. |
| `pnpm exec supabase migration list --local` | Exit 0; 12/12 migration local/remote cocok pada active stack. |
| `pnpm db:types` | Exit 0; generated public types merefleksikan RPC Project; hanya warning MaxListeners dari CLI. |
| `pnpm test:e2e:auth` | Exit 0; 1/1. |
| `pnpm test:e2e:ui` | Exit 0; 1/1. |
| `pnpm test:e2e:activity` | Exit 0; 1/1. |
| `pnpm test:e2e:projects` | Exit 0; 1/1 dengan Axe dan mobile overflow assertion. |
| `pnpm build` | Exit 0; production build dengan route `/projects`, `/projects/new`, dan `/projects/[id]`. |
| `pnpm worker:check` | Exit 0; worker ready dan belum ada registered jobs. |
| `git diff --check` | Exit 0; hanya warning line-ending LF/CRLF. |

Clean rebuild memakai project ID/path/port disposable terpisah; migration dari nol, pgTAP, DB lint,
dan tiga integration suite lulus. Resource Docker disposable dihentikan dengan `--no-backup`; stack
WorkPulse aktif tetap berjalan dan tidak di-reset. Warning Next.js `destination stream closed early`
pada sebagian navigasi Auth/UI tidak menyebabkan assertion gagal. Hosted/staging/production checks dan
T24 performance tetap di luar scope. Pada checkpoint historis ini T09 menjadi langkah berikutnya;
status T09 terkini dicatat pada bagian authoritative di atas.

## Rencana T08 sebelum implementasi — 20 September 2026

Status pada saat rencana ditulis adalah **TODO**; implementasi belum dimulai. Rencana eksekusi lengkap untuk
Project dan context propagation tersedia di
[T08 implementation plan](verification/T08-implementation-plan.md). Plan ditujukan untuk GPT-5.6
Luna dengan reasoning `MAX` dan memecah pekerjaan menjadi T08.1-T08.9: baseline/decision, migration,
domain/types, service/actions, S09, S10, linked work/delete, browser/accessibility, dan verification.

Scope mengacu ke PRD R06, Flow F04/shared recovery, Wireframe S09-S10, Database Schema §§1-3/6,
Design.md dengan resolusi konflik §1 rencana, serta kontrak T06-T07. Plan menetapkan create Project
idempotent, owner/revision boundary, status `planned`/`active`/`completed`, partial dates, list cursor,
Activity relink yang menurunkan Experience dari Project, propagation context atomik, dan delete yang
mempertahankan Activity/Chat/Experience. Achievement, Evidence, Dashboard/Timeline, AI, dan CV tetap
deferred ke task pemiliknya; seam T09/T11/T20 dicatat eksplisit.

Perubahan pada sesi perencanaan hanya dokumen plan dan checkpoint status. Bagian ini bersifat historis;
implementasi aktual dicatat pada bagian Eksekusi T08 di atas. Tidak ada aplikasi,
migration, schema/RPC/RLS/grant, generated type, dependency, lockfile, worker, atau test result yang
berubah/diklaim. Dirty changes remediasi T07 yang sudah ada harus dipertahankan saat eksekusi. Gate M2
tetap terbuka sampai T08-T12 selesai.

## Remediasi review T07 — 20 September 2026

Status authoritative saat ini: **DONE**. Tiga gap review pasca-T07 sudah ditutup: restored edit
draft kini terikat pada base revision dan memerlukan review/rebase eksplisit bila stale/unknown;
edit Note/Chat mempertahankan structured fields canonical yang sudah ada; dan kegagalan context
options memiliki safe code, localized message key, serta correlation ID yang diteruskan konsisten
ke fatal/degraded UI.

Implementasi hanya menyentuh session draft, Activity action/form/context/page boundaries, i18n, unit
tests, dan Activity browser regression. Tidak ada migration, schema/RPC/RLS/grants, generated DB
types, dependency, worker, atau scope T08 yang berubah. Decision record ada di
[decision 0011](decisions/0011-t07-review-remediation.md); rencana dan bukti lengkap ada di
[T07 review remediation plan](verification/T07-review-remediation-plan.md) dan
[verification T07](verification/T07-activity-ui.md).

Quality gates remediasi lulus: install frozen, lint, typecheck, 27 file/130 unit tests, Activity
integration 6/6, Storage integration 1/1, production build, worker check, pgTAP 240/240, DB lint,
local migration ledger 9/9, Auth/UI/Activity E2E masing-masing 1/1, Axe, responsive 360/1440,
reduced motion, dan `git diff --check`. Supabase yang diuji hanya stack lokal; nilai credential tidak
dicatat dalam artefak dan database aktif tidak di-reset. Warning Next.js `destination stream closed
early` pada sebagian navigasi E2E tidak menyebabkan assertion gagal.

Tidak dijalankan: `pnpm db:types`, clean disposable rebuild, hosted/staging/production checks, dan
T24 performance; schema/RPC tidak berubah dan item tersebut berada di luar acceptance T07. T08 belum
dimulai. Gate M2 tetap terbuka sampai T08–T12 selesai.

## Eksekusi T07 — 18 September 2026

Status historis pada 18 September: **DONE sebelum review; kemudian dibuka kembali untuk remediasi**.
T07 menghubungkan S05–S06 ke persistence T06: Quick log Note/Form/Chat,
owner-scoped Activity list dan detail, URL filters/cursor, edit dengan optimistic revision dan
conflict recovery, serta bilingual/responsive/accessibility states. Acceptance ditrace ke PRD R04,
Flow F02/shared recovery, Wireframe S05–S06, Database Schema §§1–3/6, dan Design.md.

Tidak ada migration, perubahan schema/RPC/generated DB types, dependency, AI, Achievement, Evidence,
Project CRUD, atau Activity delete dalam scope T07. Seluruh perubahan T05–T06 yang belum di-commit
tetap dipertahankan. Rincian scope/file/acceptance dan hasil aktual ada di
[verification T07](verification/T07-activity-ui.md) dan [rencana eksekusi](verification/T07-implementation-plan.md).

Quality gates akhir lulus: install frozen, lint, typecheck, 25 file/124 unit tests, Activity
integration 6/6, Storage integration 1/1, production build, worker check, pgTAP 240/240, DB lint,
local migration ledger 9/9, Auth/UI/Activity E2E masing-masing 1/1, Axe WCAG 2.2 A/AA, responsive
360/1440 light/dark, dan `git diff --check`. Supabase yang diuji hanya stack lokal; output key
`db:status` disembunyikan dan tidak ada hosted project yang tertaut. Database aktif tidak di-reset.

Langkah berikutnya adalah mengeksekusi remediasi T07. T08 Projects dan context menunggu remediasi
selesai. Gate M2 tetap terbuka sampai T07 kembali DONE dan T08–T12 selesai.

## Rencana remediasi review T06 — 17 September 2026

Status authoritative saat ini: **DONE**. Remediasi review menutup tiga gap boundary service Activity:
missing/invalid session sekarang menjadi `UNAUTHENTICATED`, create replay mengembalikan receipt
immutable dari RPC, dan setiap `ActivityServiceError` memiliki localized message key serta UUID
correlation ID.

Rencana lengkap dan hasil aktual ada di
[T06 review remediation plan](verification/T06-review-remediation-plan.md). Acceptance dan command
terakhir dicatat dalam [verification T06](verification/T06-activity-persistence.md) dan
[decision 0010](decisions/0010-t06-activity-service-contract.md). Perubahan hanya pada service/domain
contract, tests, dan dokumen. Tidak ada perubahan RPC, schema, migration, RLS, grants, package
version, lockfile, generated database types, atau UI.

Sebelum perbaikan, regression unit baru gagal 8/8: missing session menjadi `UNAVAILABLE`, error
tidak memiliki `messageKey`/`correlationId`, dan create mengembalikan row live revision 2 melalui
query tambahan. Setelah perbaikan, lint, typecheck, 23 file / 112 unit tests, Activity integration
6/6, Storage integration 1/1, build, worker check, pgTAP 240/240, DB lint, migration list 9/9, dan
`git diff --check` lulus.

T07 tetap `TODO` dan belum dimulai. T07 — Capture dan Activity UI — menjadi task berikutnya setelah
T06 selesai. Gate M2 tetap terbuka sampai T06–T12 selesai.

## T06 Activity persistence — 17 September 2026

Status akhir: **DONE** setelah remediasi review. UI Capture, list/detail, dan feedback save belum
dimulai; semua itu tetap pada T07. Scope mengikuti T06 implementation plan dan trace PRD R04 / Content
and AI behavior, Flow F02 / shared recovery, Screens S05/S06, dan Database Schema §§1–3/6.

Migration `20260917160000_t06_activity_persistence.sql` diterapkan forward-only ke Supabase lokal
aktif tanpa reset; `migration up` selanjutnya menghasilkan `applied: []`. Clean rebuild pada
project disposable `workpulse_t06clean202609171620` menerapkan sembilan migration plus seed.
pgTAP 240/240, Activity integration 6/6, dan Storage integration 1/1 lulus pada stack aktif saat
remediasi; tidak ada reset atau migration baru. Clean rebuild sebelumnya tetap menjadi bukti T06 SQL
dan tidak diulang karena remediasi ini hanya mengubah TypeScript. Container, volume, network, dan
folder clean rebuild sudah dihapus; stack aktif tetap tidak linked ke hosted.

Acceptance mencakup raw text persis tanpa trimming/truncation, Chat first message atomik, idempotent
replay, batas Unicode 10.000, exact date/timezone, owner isolation dan direct mutation denial,
revision conflict, context lifecycle, serta keyset pagination 30 baris. Detail per-case, file,
replay receipt setelah edit dan project experience propagation, batas Unicode 10.000, exact
date/timezone, owner isolation dan direct mutation denial, revision conflict, context lifecycle,
serta keyset pagination 30 baris. Detail ada pada [verification T06](verification/T06-activity-persistence.md),
[decision 0009](decisions/0009-activity-persistence.md), dan [decision 0010](decisions/0010-t06-activity-service-contract.md).

Perubahan remediasi ada pada `src/features/activity/activity-service.ts`,
`src/domain/activity/contracts.ts`, `src/domain/database-types.ts`, unit/integration tests, decision
0010, verification T06, status, dan rencana remediasi. `createActivity()` mengembalikan lima-field
receipt yang frozen; current Activity/Chat dibaca melalui `getActivity()`. Error service memakai
key dictionary yang sudah ada, field errors bertipe `MessageKey`, pesan diagnostics generik, dan
UUID baru per instance.

### Quality gates akhir remediasi

| Command | Hasil aktual |
| --- | --- |
| `pnpm install --frozen-lockfile` | Exit 0; dependencies sudah tersedia, lockfile tidak berubah. |
| `pnpm lint` | Exit 0; zero warnings. |
| `pnpm typecheck -- --incremental false` | Exit 0. |
| `pnpm test` | Exit 0; 23 file / 112 tests. |
| `pnpm test:integration:activity` | Exit 0; 6/6 terhadap stack lokal, termasuk anonymous session dan replay setelah edit/context propagation. |
| `pnpm test:integration:storage` | Exit 0; 1/1 terhadap stack lokal. |
| `pnpm build` | Exit 0; production build. Sandbox awal menolak write ke `.next`; rerun dengan akses workspace berhasil. |
| `pnpm worker:check` | Exit 0; worker ready, belum ada registered jobs seperti yang diharapkan pada T06. |
| `pnpm db:test` | Exit 0; 240/240 pgTAP assertion. |
| `pnpm db:lint` | Exit 0; tidak ada error pada severity `error`. |
| `pnpm exec supabase migration list --local` | Exit 0; 9 migration lokal cocok dengan ledger database. |
| `git diff --check` | Exit 0; peringatan line-ending LF/CRLF saja. |

Integration menggunakan key dari status Supabase lokal hanya sebagai process environment; secret tidak
dicetak atau disimpan. Account fixture dibersihkan oleh test, dan database aktif tidak di-reset.
`db:types` tidak dijalankan karena schema/RPC tidak berubah. Browser E2E tidak dijalankan karena
tidak ada route/component UI yang berubah. Clean rebuild tidak diulang karena tidak ada SQL; hosted
migration, staging performance, dan production tetap di luar scope. Advisory PL/pgSQL lama tentang
`v_revision` tercatat pada verification T06; konfigurasi repo `pnpm db:lint` tidak melaporkan error.

Dependensi: T01–T05 DONE. Langkah berikutnya T07 Capture dan Activity UI. Gate M2 tetap terbuka
sampai seluruh T06–T12 selesai.

## Review T05 private storage policy (checkpoint sebelum T06) — 17 September 2026

Status saat ini: **DONE**. Temuan review P1 ditutup dengan migration forward-only
`20260917134500_t05_storage_policy_hardening.sql`, policy `workpulse_private_server_only` yang
restriktif untuk `anon`/`authenticated`, dan regression pgTAP broad-policy. Migration T05 historis
tidak diubah. Detail bukti ada di [verification T05](verification/T05-private-storage-foundation.md),
[decision 0008](decisions/0008-private-storage-restrictive-policy.md), dan
[rencana remediasi](verification/T05-review-remediation-plan.md).

Reproduksi sebelum perbaikan membuat satu row WorkPulse terlihat oleh `authenticated` meskipun
cleanup lama tidak mendeteksi policy generik. Seluruh policy dan object fixture hilang sesudah
`ROLLBACK`. Sesudah perbaikan, pgTAP lulus 185/185; Storage integration dua akun tetap menolak
signing langsung 3.600 detik, mempertahankan owner URL attachment TTL 3 detik sampai expiry, dan
membuktikan upload/delete user-token tidak mengubah object.

Migration diterapkan forward-only ke database Supabase lokal aktif tanpa reset. Clean rebuild pada
project disposable `workpulse_t05_hardening_20260917_1345` menerapkan delapan migration dan seed,
lalu pgTAP, DB lint, dan Storage integration lulus. Project disposable beserta folder, container,
volume, dan network sudah dibuang; database aktif tetap sehat dan project tidak linked ke hosted.
Gate M1 ditutup kembali. T06 menjadi task berikutnya dan belum dimulai.

Dependensi: T02 minimum selesai; T01–T04 tetap DONE. Scope: hardening Storage boundary T05 untuk PRD R01/R07 dan Database Schema §4/§6; tidak memulai T06 atau T10+.

File remediasi: migration baru `supabase/migrations/20260917134500_t05_storage_policy_hardening.sql`, regression `supabase/tests/database/private_storage.test.sql`, decision 0008, verification T05, rencana remediasi ini, dan checkpoint status ini. `tests/integration/private-storage.test.ts` sudah memiliki coverage langsung TTL 3.600 detik dan tidak memerlukan perubahan.

Quality gates aktual lulus: install, lint, typecheck, unit 19 file/88 test, Storage integration 1/1, production build, worker check, pgTAP 185/185, DB lint, migration list delapan migration, clean disposable rebuild, dan `git diff --check`. Rincian perintah dan batasan test DELETE SQL ada di verification T05.

Checks tidak dijalankan: browser E2E, karena UI tidak berubah; hosted Storage/production deployment, karena scope hanya stack lokal dan tidak ada migrasi hosted yang diminta. Blocker T05/M1: tidak ada. Scanner nyata, quota/reservation, dan lifecycle evidence tetap scope task berikutnya.

## Deliverable desain — 16 September 2026

Permintaan terarah mockup S01–S14: DONE untuk 14 screen representatif, bukan implementasi fitur. Acuan: Design.md root, wireframe S01–S14 (R01–R10/F01–F07), keputusan scope IMPLEMENTATION_PLAN §1. Catatan desain ini terpisah dari status implementasi T01–T25.

File: `design-mockups/` di root, berisi galeri `index.html`, S01–S14 HTML, CSS, font lokal berlisensi OFL, 56 PNG desktop/mobile light/dark, generator dan catatan verifikasi. `node design-mockups/build.mjs` berhasil; `node design-mockups/render.mjs` berhasil untuk 56 render pada 1440/360 px, tanpa horizontal overflow, font terpasang, menu mobile dan autofocus Quick log lolos. Bukti: `design-mockups/verification.json` dan `design-mockups/README.md`.

Keterbatasan: data ilustrasi dan aksi simulasi; belum semua state alternatif, audit aksesibilitas menyeluruh, atau integrasi produk. Build/test aplikasi tidak dijalankan karena deliverable terpisah dari aplikasi. Langkah berikutnya: review desain; implementasi berikutnya tetap mengikuti dependensi task tracker.

Terakhir diperbarui untuk desain: 16 September 2026.

## Remediasi review T03–T04 — 17 September 2026

Status: **DONE.** Empat temuan pada [rencana remediasi](verification/T03-T04-review-remediation-plan.md) sudah ditutup dengan acceptance database, replay, history guard, draft isolation, field-error association, dan Axe pada error state. Checkpoint T03/T04 bertanggal 16 September di bawah tetap menjadi catatan historis; status saat ini ada pada checkpoint remediasi bertanggal 17 September.

Scope: direct INSERT foundation dan validasi database (R01, F01, S12), immutable create replay, perlindungan Quick log pada Back/Forward (R04, F02, S05), serta hubungan field error dan kontrol dengan audit Axe WCAG A/AA. Tidak memulai T05 atau fitur bisnis berikutnya.

Baseline sebelum perubahan, semua exit 0: `pnpm install --frozen-lockfile`; `pnpm lint`; `pnpm typecheck -- --incremental false`; `pnpm test` (13 file / 51 test); `pnpm build`; `pnpm db:test` (117 assertion); `pnpm db:lint`; `pnpm test:e2e:auth` (1 test); `pnpm test:e2e:ui` (1 test). Baseline lengkap tetap pada bagian historis. Final acceptance dan file list tercatat di [checkpoint remediasi](#checkpoint-remediasi-t03t04) serta [verification T03](verification/T03-auth-profile.md) dan [verification T04](verification/T04-design-system-app-frame.md).

Supabase hanya lokal; `linked_project: null`. Migration baru diterapkan secara forward-only pada database WorkPulse lokal tanpa reset volume tersebut. Clean reset dijalankan pada project disposable terpisah, lalu container, volume, network, dan foldernya dihapus setelah verifikasi. Hosted SMTP, project hosted, dan deployment tidak digunakan.

Pada saat checkpoint remediasi ini ditulis, task berikutnya adalah T05 Private storage foundation; Gate M1 masih terbuka sampai acceptance T05 selesai.

## Task tracker

| ID | Paket | Status |
| --- | --- | --- |
| T01 | Bootstrap | DONE |
| T02 | Schema dan tenant boundary | DONE |
| T03 | Auth dan profil | DONE |
| T04 | Design system dan app frame | DONE |
| T05 | Private storage foundation | DONE |
| T06 | Activity persistence | DONE |
| T07 | Capture dan activity UI | DONE |
| T08 | Projects dan context | DONE |
| T09 | Manual achievements dan skills | DONE |
| T10 | Evidence reservation dan screening | DONE |
| T11 | Evidence UI dan lifecycle | DONE |
| T12 | Dashboard dan timeline | DONE |
| T13 | AI jobs dan consent | DONE |
| T14 | Detection dan review | DONE |
| T15 | Import staging | DONE |
| T16 | Import commit | DONE |
| T17 | Import review UI | DONE |
| T18 | CV schema dan selection | DONE |
| T19 | CV builder dan overrides | DONE |
| T20 | CV freshness dan deletion | DONE |
| T21 | Export backend | DONE |
| T22 | Preview dan PDF QA | DONE |
| T23 | Account deletion dan retention | DONE |
| T24 | Instrumentation dan performance | DONE |
| T25 | Regression dan release handoff | DONE |
| T26 | Import CV tanpa AI (parser aturan) | DONE |
| T27 | Bottom tab bar mobile | DONE |
| T28 | Pilihan Dengan AI / Tanpa AI di setiap import | DONE |
| T29 | Masuk dengan Google | DONE |
| T30 | Animasi dan loading | DONE |
| T31 | Tab bar mobile mengambang | DONE |
| T32 | Landing page dan halaman legal | DONE |
| T33 | Multi-select di daftar CV | DONE |

Status yang digunakan: TODO, IN_PROGRESS, PARTIAL, BLOCKED, DONE. DONE hanya setelah acceptance task memiliki bukti. BLOCKED harus mencantumkan dependensi konkret dan pekerjaan independen yang sudah diselesaikan.

## Checkpoint T05 sebelum review policy

Task / tanggal / status saat checkpoint:
T05 Private storage foundation / 17 September 2026 / DONE saat checkpoint; status terkini
dibuka kembali sementara untuk review policy lalu ditutup kembali sesuai remediasi di bagian atas.

Dependensi DONE:
T02 minimum; T01–T04 seluruhnya DONE.

Scope yang selesai:
- Bucket private `workpulse-private`, key owner/category/object kanonik, module admin server-only, authorization dari server auth context, validasi metadata, safe errors, dan signed download 1–300 detik dengan attachment disposition.
- Durable `internal.storage_jobs`: idempotent enqueue, atomic claim, 120-second lease, attempt-token guard, explicit retry, serta tanpa FK ke parent/profile.
- Scanner contract fail-closed; belum ada real vendor atau status file `ready`. Upload UI, quota reservation, evidence domain schema, dan worker daemon tetap pada task setelah T05.
- Gate M1 ditinjau dan ditutup. Detail acceptance, file list, perintah, hasil, dan limitation ada di [verification T05](verification/T05-private-storage-foundation.md) dan [decision 0007](decisions/0007-private-storage-foundation.md).

Migration dan keputusan:
`20260917090000_t05_private_storage_foundation.sql` diterapkan forward-only ke Supabase lokal; tidak reset database aktif. `internal.storage_jobs` tidak mengubah public schema atau `database.types.ts`. Decision 0007 menjelaskan provider-owned ACL yang tidak dapat dicabut role migrasi; RLS tanpa WorkPulse policy dan direct user-token denial diverifikasi lewat test lokal.

Acceptance dan perintah:
Lint, typecheck, 19 file / 88 unit tests, local storage integration dua akun 1/1, production build, worker check, pgTAP aktif 174/174, DB lint, migration list, clean disposable rebuild (174/174 + DB lint), serta `git diff --check` lulus. Catatan rinci ada di verification record T05.

Batasan / langkah berikutnya:
Tidak ada hosted storage, production deployment, scanner malware nyata, reservation/quota, signature/actual-byte validation, atau upload UI pada T05. Container/volume/network disposable sudah dibuang; working folder sementara masih ada di `%TEMP%` setelah penghapusan folder ditolak policy shell. Langkah berikutnya T06 Activity persistence.

## Checkpoint remediasi T03–T04

Task / tanggal / status:
Remediasi review setelah T03/T04 / 17 September 2026 / DONE.

Dependensi DONE:
T01 Bootstrap, T02 Schema dan tenant boundary, T03 Auth dan profil, serta T04 Design system dan application frame.

Scope yang selesai:
- Direct authenticated INSERT pada experiences, education, certifications, dan skills dicabut. Database limits/URL/canonical-null checks disejajarkan dengan contract TypeScript, dengan data preflight yang menolak incompatibility tanpa mengubah nilai lama.
- `internal.operation_requests.result_payload` menyimpan hasil create immutable dalam transaksi yang sama. Replay identik tetap mengembalikan snapshot setelah row diubah/dihapus; key dengan payload berbeda mendapat conflict stabil.
- Back/Forward pada form dirty menampilkan konfirmasi dan menjaga URL serta draft. Quick log memakai owner UUID pada key session draft dan tetap mempertahankan note sampai persistence Activity tersedia di T07.
- Semua `FieldError` memakai ID deterministic dan hubungan ARIA langsung; draft form dipulihkan untuk semua action errors. Axe memeriksa tag WCAG 2.0/2.1/2.2 A/AA tanpa filter severity.
- Tidak ada T05+ dimulai, tidak ada schema lama atau dokumen sumber yang diubah, dan tidak ada dependency baru.

File yang berubah:
- Migration/test database: `supabase/migrations/20260916190000_t03_foundation_contract_hardening.sql`, `supabase/tests/database/foundation.test.sql`.
- Domain/UI: `src/domain/profile/field-contract.ts`, `src/domain/routes/unsaved-navigation.ts`, `src/components/forms/field-error-binding.ts`, `src/components/forms/session-draft.ts`, `src/components/forms/action-feedback.tsx`, `src/components/ui/unsaved-changes.tsx`, `src/components/ui/dialog.tsx`, `src/components/ui/inline-error.tsx`, `src/features/activity/quick-log-capture.tsx`, `src/app/(workspace)/activity/new/page.tsx`, `src/features/auth/sign-in-client.tsx`, `src/features/auth/update-password-form.tsx`, `src/features/profile/foundation-actions.ts`, `src/features/profile/foundation-editors.tsx`, `src/features/profile/onboarding-form.tsx`, `src/features/profile/profile-editor.tsx`, `src/features/profile/schemas.ts`.
- Tests: `tests/unit/field-error-binding.test.ts`, `tests/unit/unsaved-navigation.test.ts`, `tests/e2e/helpers/accessibility.ts`, `tests/e2e/app-frame.spec.ts`, `tests/e2e/auth-profile.spec.ts`.
- Records: `docs/decisions/0006-t03-t04-review-remediation.md`, `docs/verification/T03-auth-profile.md`, `docs/verification/T04-design-system-app-frame.md`, and this file.

Migration dan keputusan:
`20260916190000_t03_foundation_contract_hardening.sql` adalah migration forward-only keenam, diterapkan pada local WorkPulse DB. Preflight menghentikan migration bila nilai existing melanggar contract; tidak ada truncation atau rewrite. Decision `0006-t03-t04-review-remediation.md` mencatat mutation boundary, snapshot/legacy marker, history guard, Quick log owner scope, dan error accessibility. `database.types.ts` tidak berubah karena typegen parity identik.

Acceptance checklist serta bukti:
- [x] pgTAP membuktikan empat INSERT revoke, direct insert rejection, typed create success, constraints create/update, URL/duplicate/date/revision/ownership semantics: 139/139 assertions pada DB asli dan disposable.
- [x] Replay setelah update dan delete mengembalikan snapshot; changed payload memakai stable error; row tidak dibuat kembali.
- [x] Two-session replay mengembalikan ID sama, menyimpan satu skill dan satu ledger row dengan snapshot cocok ke row; fixture dibersihkan.
- [x] Clean reset disposable `workpulse_t03_t04_20260917` menerapkan enam migration dan seed; seed count 2 auth users, 2 completed profiles, 2 experiences, 1 education, 1 project, 2 skills; pgTAP dan DB lint lulus. Resources disposable dihapus dan `supabase_db_WorkPulse` dipertahankan.
- [x] Typegen output dari local DB identik dengan `src/server/supabase/database.types.ts` setelah normalisasi line ending.
- [x] Auth E2E lulus 1/1: invalid sign-in/onboarding, field errors, profile conflict, partial-date recovery, foundation CRUD, owner-isolated Quick log draft, recovery, and sign-out cleanup.
- [x] UI E2E lulus 1/1: Back/Stay/Continue/Forward, mobile Quick log focus, filter history, keyboard/drawer focus, WCAG A/AA Axe error states, 360/1440 viewport dan light/dark tanpa overflow.
- [x] Default Playwright smoke lulus 2/2; lint, typecheck, 15 file/55 unit tests, build, DB status, migration list, pgTAP, DB lint, type parity, dan `git diff --check` berhasil.

Perintah verifikasi dan hasil aktual:
- `pnpm install --frozen-lockfile` — exit 0; dependencies sudah tersedia.
- `pnpm lint` — exit 0; zero warnings. `pnpm typecheck -- --incremental false` — exit 0. `pnpm test` — exit 0; 15 files / 55 tests. `pnpm build` — exit 0.
- `pnpm db:status` — exit 0; `linked_project: null`. `supabase migration list --local` — exit 0; enam migration tersinkron termasuk versi `20260916190000`.
- `pnpm db:test` — exit 0; 139/139. `pnpm db:lint` — exit 0; no schema errors. `pnpm db:types` — exit 0 dan parity identik.
- Disposable: `pnpm db:reset -- --local --workdir <disposable> --yes` exit 0; `pnpm db:test -- --workdir <disposable>` exit 0 (139/139); `pnpm db:lint -- --workdir <disposable>` exit 0. Setelah cek project ID/path, stop dengan `--no-backup`; container, volume, network, dan folder disposable sudah tidak ada.
- `pnpm test:e2e` — exit 0; 2 smoke tests. `pnpm test:e2e:auth` — exit 0; 1 test. `pnpm test:e2e:ui` — exit 0; 1 test. Screenshots desktop/mobile light/dark telah ditinjau.
- `git diff --check` — exit 0; Git hanya memberi notifikasi konversi LF/CRLF pada working tree.

Checks yang belum dijalankan beserta alasan:
Hosted Supabase, production SMTP/redirect delivery, dan deployment tidak dijalankan karena di luar scope remediasi serta tidak ada klaim readiness production. Checks lokal yang diwajibkan plan semuanya dijalankan.

Risiko atau blocker konkret:
Tidak ada blocker untuk T03/T04. `pnpm db:status` mencatat imgproxy dan pooler pada stack WorkPulse asli berhenti; PostgreSQL/Auth/API/Mailpit yang dipakai acceptance tetap berfungsi. Hosted email dan deployment masih menjadi integration work sebelum production.

Langkah berikutnya:
T05 Private storage foundation. Gate M1 tetap terbuka sampai acceptance T05 selesai.

## Checkpoint T04

Task / tanggal / status:
T04 Design system dan application frame / 16 September 2026 / DONE.

Dependensi DONE:
T01 Bootstrap, T02 Schema dan tenant boundary, dan T03 Auth dan profil.

Scope yang selesai:
- Token semantic sage untuk light/dark, control border dan focus contrast, warna status,
  typography, spacing, radius, shadows, focus, touch targets, dan reduced motion.
- Theme switch menyimpan pilihan `light`/`dark` dalam cookie `wp-theme`; tanpa pilihan
  eksplisit, tema sistem dipakai. Root bootstrap menerapkan atribut sebelum workspace paint.
- Route group workspace tetap memakai URL canonical. Server layout hanya membungkus
  profile yang sudah selesai; onboarding provisional tetap melalui flow T03.
- Frame desktop/mobile menyediakan skip link, enam navigasi canonical, profile/settings,
  sign out, theme switch, dan Quick log. Drawer memakai native dialog dengan Escape dan
  mengembalikan fokus ke tombol pemicu.
- Route Activity menerima filter GET `from`, `to`, `project`, memulihkan state dari URL,
  mendukung back/forward, menghilangkan nilai kosong, dan tidak memperlakukan query lain
  sebagai state filter. `/activity/new` memfokuskan input; save tetap unavailable.
- Achievements, Projects, Timeline, dan CV memakai unavailable state tanpa data contoh,
  fake success, maupun persistence yang belum ada.
- Shared UI states dipakai oleh frame, placeholder, Dashboard, dan Profile: controls,
  card/badge, tooltip, dialog, toast, skeleton, empty/unavailable/error, unsaved guard,
  named delete, dan revision conflict. T03 server action, owner, revision, operation key,
  dan session draft contracts tetap berlaku.
- Copy dan accessible names untuk navigasi, tema, Activity, Quick log, placeholder, serta
  state bersama tersedia dalam locale `en` dan `id` melalui dictionary produk.
- Keputusan token/control contrast, cookie tema, native dialog, package pins, filter
  allowlist, dan placeholder scope ada di
  [0005-design-system-application-frame.md](decisions/0005-design-system-application-frame.md).

File T04 yang ditambah atau disesuaikan:
`README.md`, `package.json`, `pnpm-lock.yaml`, `playwright.config.ts`,
`playwright.ui.config.ts`, `src/app/layout.tsx`, `src/app/globals.css`,
`src/app/(workspace)/` (layout, loading, Dashboard/Profile, dan lima destination pages
beserta Quick log), `src/styles/tokens.css`, `src/components/layout/`,
`src/components/ui/`, `src/components/forms/` (feedback, submit, conflict),
`src/features/profile/` (frame/form adaptation), `src/features/auth/sign-out-form.tsx`,
`src/domain/routes/url-filters.ts`, `src/domain/theme/theme-preference.ts`,
`src/server/supabase/server.ts`, `src/i18n/messages.ts`,
`tests/unit/theme-preference.test.ts`, `tests/unit/url-filters.test.ts`,
`tests/unit/session-draft.test.ts`, `tests/e2e/app-frame.spec.ts`,
`tests/e2e/auth-profile.spec.ts`, dan decision/verification records T04.
Tidak ada migration, schema, database type, atau worker yang diubah.

Acceptance checklist serta bukti:
- [x] Clean install `pnpm install --frozen-lockfile` berhasil; lockfile pnpm tunggal,
      `lucide-react` 1.46.0 dan `@axe-core/playwright` 4.12.1 dipin exact.
- [x] `pnpm lint` lulus dengan zero warnings; `pnpm typecheck -- --incremental false`
      lulus.
- [x] `pnpm test` lulus: 13 files, 51/51 tests, termasuk tema/token contrast, URL
      filters, dan draft-key isolation.
- [x] `pnpm build` menghasilkan production build. E2E UI juga membangun dan menjalankan
      production server sebelum pengujian.
- [x] `pnpm test:e2e` lulus: 2 smoke tests (health dan anonymous root).
- [x] `pnpm test:e2e:auth` lulus: 1 end-to-end test meliputi signup/confirmation,
      onboarding, recovery, profile, draft/conflict, CRUD foundation, named delete,
      dan sign out pada Supabase lokal/Mailpit.
- [x] `pnpm test:e2e:ui` lulus: 1 authenticated test meliputi enam route/active states,
      explicit dan system theme, URL filter/reload/back/forward, Quick log focus, unsaved
      guard, skip link, drawer/Escape/focus return, reduced motion, sign out, serta
      viewport 360/1440 di light/dark untuk Dashboard, Activity, Quick log, dan Profile.
- [x] Axe route scans Dashboard, Activity, dan Profile melaporkan 0 serious/critical
      violations. Screenshot light/dark desktop, mobile, serta mobile drawer ditinjau;
      tidak terlihat clipping atau horizontal overflow.
- [x] Tidak ada fake success, placeholder records, database migration, atau business
      persistence yang diperkenalkan. T05 berikutnya; Gate M1 masih terbuka.

Perintah dan hasil aktual terakhir:
`pnpm install --frozen-lockfile` exit 0; `pnpm lint` exit 0; `pnpm typecheck -- --incremental false`
exit 0; `pnpm test` exit 0 (13 files / 51 tests); `pnpm build` exit 0;
`pnpm test:e2e` exit 0 (2 tests); `pnpm test:e2e:auth` exit 0 (1 test);
`pnpm test:e2e:ui` exit 0 (1 test, Axe serious/critical 0). Bukti E2E menggunakan
Supabase lokal, Auth email confirmation, Mailpit, dan Chromium; tidak ada hosted account
atau production service yang diakses.

Checks yang tidak dijalankan beserta alasan:
`pnpm db:reset`, `pnpm db:test`, `pnpm db:lint`, dan `pnpm db:types` tidak dijalankan
untuk T04 karena tidak ada migration/schema/type changes dan suite database tidak
termasuk acceptance task ini. `pnpm db:status` tidak dijadikan bukti; status container
lokal diperiksa secara read-only. Hosted SMTP dan deployment tidak diuji karena bukan
scope T04.

Blocker: tidak ada untuk T04. Activity/project/achievement/timeline/CV masih state
unavailable sampai task bisnis terkait; itu adalah batas scope yang direncanakan.

Langkah berikutnya:
T05 Private storage foundation sesuai dependency plan. Jangan menutup Gate M1 sampai
acceptance T05 selesai.

## Checkpoint T03

Task / tanggal / status:
T03 Auth dan profil / 16 September 2026 / DONE.

Dependensi DONE:
T01 Bootstrap dan kontrak proyek; T02 Schema dasar dan tenant boundary.

Scope yang selesai:
- Auth SSR, lifecycle routing, confirmation/recovery actions, profile/onboarding, dan
  empat foundation editor tetap pada scope T03. Identitas mutation berasal dari
  session server, RLS, dan RPC; client tidak dipercaya mengirim owner ID.
- Phase 1: sessionStorage draft memakai key versi baru per authenticated profile ID
  dan form. Legacy key tanpa owner dibuang. Password, hidden/server fields, identity,
  revision, file, serta field tak dikenal tidak disimpan. Sign-out membersihkan draft
  milik akun aktif.
- Phase 2: conflict reload/retry memakai field allowlist per form. Record identity,
  owner, revision, timestamps, lifecycle, dan discriminator terlindungi. Experience
  kind dipetakan ke control experience_kind; tanggal memakai mapping precision.
  Reload mengganti field editable dan expected_revision; retry mempertahankan input
  lokal, mengubah expected_revision saja, dan melakukan satu resubmit.
- Phase 3: create experience, education, certification, dan skill menggunakan typed
  authenticated RPCs dan tidak memakai direct insert di saveFoundationAction.
  Operation key UUID tersimpan per owner/form sampai success; error/ambiguous retry
  mempertahankan key. Private operation_requests menggunakan unique
  (user_id, operation_kind, operation_key), input_revision 0, hash SHA-256 atas
  canonical JSONB, dan owned result. Ledger + row create terjadi pada satu transaksi.
  Identik replay mengembalikan row yang sama; payload berbeda untuk key sama ditolak.
  Update/delete tetap memakai RPC revision-checked yang sudah ada.
- Migration, action, dan conflict errors memakai safe localized results tanpa raw
  database message atau data record akun lain.
- E2E Auth/profile dijalankan terhadap Supabase lokal dengan confirmation dan Mailpit:
  signup/verification, manual onboarding, dashboard, recovery/password update,
  isolation dua akun, revision conflict, draft restore, CRUD foundation, partial dates,
  dan sign-out lulus.
- Recovery token-hash lokal menghasilkan AMR `otp`; password update mengharuskan
  callback `type=recovery` yang sudah diverifikasi, cookie flow HttpOnly, dan bukti AMR
  terbaru. PKCE tanpa type tetap mengharuskan AMR `recovery`.
- Scope tetap T03; T04 belum dimulai.

File yang berubah pada remediation:
src/components/forms/session-draft.ts, src/components/forms/conflict-controls.tsx,
src/components/forms/operation-key.ts, src/features/auth/sign-out-form.tsx,
src/app/dashboard/page.tsx, src/app/settings/profile/page.tsx,
src/features/profile/onboarding-form.tsx, src/features/profile/profile-editor.tsx,
src/features/profile/foundation-editors.tsx, src/features/profile/foundation-actions.ts,
src/features/profile/onboarding-draft-cleanup.tsx,
src/server/auth/recovery-session.ts, src/server/supabase/database.types.ts,
src/i18n/messages.ts,
tests/unit/session-draft.test.ts, tests/unit/conflict-mapping.test.ts,
tests/unit/operation-key.test.ts, tests/unit/recovery-session.test.ts,
tests/e2e/auth-profile.spec.ts,
supabase/tests/database/foundation.test.sql,
supabase/migrations/20260916170000_t03_foundation_create_idempotency.sql,
docs/decisions/0003-auth-session.md, docs/decisions/0004-foundation-create-idempotency.md,
docs/verification/T03-auth-profile.md, docs/IMPLEMENTATION_STATUS.md.
Daftar T03 baseline sebelumnya tetap dirinci di verification record.

Migration dan keputusan:
Migration 20260916170000_t03_foundation_create_idempotency.sql membuat private
operation ledger dan empat authenticated typed create RPCs. Supabase migration list
menunjukkan versi 20260916170000 pada repository dan database lokal; db push
melaporkan local database up to date. Keputusan transaction/key/hash/error tercatat
di docs/decisions/0004-foundation-create-idempotency.md. `database.types.ts` dihasilkan
ulang dari schema lokal dan dibandingkan dengan output typegen baru; hasilnya identik.

Acceptance checklist serta bukti:
- [x] Draft isolation dan allowlist unit test: tests/unit/session-draft.test.ts.
- [x] Conflict field/date mapping unit test: tests/unit/conflict-mapping.test.ts.
- [x] Create-key UUID/storage unit test: tests/unit/operation-key.test.ts.
- [x] Full pnpm test lulus: 11 files, 43/43 tests.
- [x] Local foundation pgTAP: 117/117 assertions, zero failures, plan 1..117,
      transaction rollback.
- [x] Two-session local PostgreSQL replay check: concurrent second call menunggu
      first commit; kedua call menerima ID sama; satu skill dan satu ledger row.
      Row test dihapus setelah check.
- [x] pnpm install --frozen-lockfile, pnpm lint, pnpm typecheck, pnpm test, pnpm build,
      pnpm db:lint, pnpm db:test, pnpm db:types, dan pnpm test:e2e:auth lulus.
- [x] Generated `database.types.ts` identik dengan output baru dari schema Supabase
      lokal.
- [x] Auth lokal menggunakan email confirmation (`mailer_autoconfirm=false`); signup,
      verification, recovery, dan update password terbukti melalui Mailpit.
- [x] `pnpm db:reset` dijalankan dari nol pada stack Supabase disposable dengan
      project ID `workpulse-t03-disposable-20260916`; kelima migration dan seed lulus.
      `db:test` (117/117) dan `db:lint` lulus pada database hasil reset. Volume asli
      `supabase_db_WorkPulse` dipertahankan dan stack WorkPulse dinyalakan kembali.

Perintah verifikasi terakhir:
1. pnpm lint — exit 0, zero warnings.
2. pnpm typecheck -- --incremental false — exit 0.
3. pnpm test — exit 0, 11 files / 43 tests.
4. pnpm build — exit 0, production build dan route generation selesai.
5. pnpm db:types — exit 0; output baru dibandingkan dengan
   src/server/supabase/database.types.ts dan identik.
6. pnpm db:test — exit 0, 1 file / 117 assertions, zero failures.
7. pnpm db:lint — exit 0, no schema errors.
8. pnpm test:e2e:auth — exit 0, 1 test passed; 22.1s test / 37.6s total.
9. Supabase Auth `GET /auth/v1/settings` — signup enabled dan
   mailer_autoconfirm=false; confirmation/recovery email ditangkap Mailpit.
10. `pnpm run db:reset -- --local --workdir <disposable project> --yes` — exit 0;
    semua lima migration diterapkan berurutan dan seed dijalankan. Seed assertion
    membuktikan 2 auth users, 2 profil selesai, 1 education, 2 experience, 1 project,
    dan 2 skill fixture. `pnpm run db:test -- --workdir <disposable project>` — exit 0
    (117/117); `supabase db lint --level error` — exit 0.
11. Stack WorkPulse asli dinyalakan kembali; DB/Auth/Kong healthy, lima migration
    masih tercatat, `mailer_autoconfirm=false`, dan volume DB asli tetap ada.
Tidak ada hosted database, production SMTP, atau data akun produksi yang diakses.

Checks yang belum dijalankan beserta alasan:
Hosted SMTP dan redirect configuration tidak diuji; pekerjaan tersebut berada di
luar acceptance lokal T03 dan tidak ada klaim email production siap.

Langkah berikutnya:
Pada checkpoint T03, langkah berikutnya adalah T04. T04 selesai dan dicatat di atas;
task berikutnya saat ini T05. Hosted SMTP tetap menjadi integration item sebelum production.

## Checkpoint T02 (sebelumnya)

Task / tanggal / status:
T02 Schema dasar dan tenant boundary / 16 September 2026 / DONE.

Dependensi DONE:
T01 Bootstrap dan kontrak proyek.

Scope yang selesai:
- Migration foundation untuk profiles, experiences, education, certifications, projects, dan skills beserta dua migration follow-up; auth profile trigger/backfill; partial dates; timezone dari katalog PostgreSQL; normalized skill; owner constraints; indexes; dan RLS.
- Semua update/delete record foundation yang sudah ada melewati RPC revision-checked dan scoped ke `auth.uid()`; grant `UPDATE`/`DELETE` langsung untuk `authenticated` dicabut. Patch profile hanya menerima field editable; onboarding, consent, dan deletion state memiliki operasi sempit.
- Seed deterministik local-only untuk fresh graduate dengan unknown education dates dan employee dengan overlapping experiences.
- Suite pgTAP transaction/rollback untuk schema, constraints, RLS dua akun, revision, direct-mutation rejection, profile lifecycle, timezone catalog, dan atomic deletion.
- Scripts `db:reset`, `db:test`, `db:lint`; README local database workflow; decision 0002; verification record.

File yang berubah:
`supabase/migrations/20260916090000_foundation_schema.sql`, `supabase/migrations/20260916120000_secure_foundation_mutations.sql`, `supabase/migrations/20260916124500_fix_foundation_rpc_row_checks.sql`, `supabase/seed.sql`, `supabase/tests/database/foundation.test.sql`, `package.json`, `README.md`, `docs/decisions/0002-foundation-schema.md`, `docs/verification/T02-foundation-schema.md`, `docs/IMPLEMENTATION_STATUS.md`. Tidak ada dependency baru atau perubahan lockfile.

Migration dan keputusan:
Keputusan ada di [0002-foundation-schema.md](decisions/0002-foundation-schema.md). Profile provisional hanya valid untuk workspace/CV setelah nama nyata dan onboarding timestamp; helper berada di schema `internal` yang tidak diekspos PostgREST. Migration follow-up mengunci update/delete dengan compare-and-swap, mengisolasi state lifecycle, dan menerima timezone yang terdaftar di `pg_timezone_names`. Extension §4 untuk jobs, import, cleanup, evidence, activities/achievements, dan CV tetap pada task terkait.

Acceptance checklist serta bukti:
Implementasi, source mapping, acceptance checklist, dan runtime evidence tercatat di [T02-foundation-schema.md](verification/T02-foundation-schema.md). Baseline PostgreSQL 17 sebelumnya dibangun ulang dengan seed; dua migration review kemudian diterapkan incremental pada database lokal. Seluruh 94 assertion pgTAP lulus dan DB lint melaporkan tidak ada schema error. `db:status` mengonfirmasi `linked_project: null`.

Perintah verifikasi dan hasil aktual:
Pada review follow-up: `pnpm lint` exit 0 · `pnpm typecheck` exit 0 · `pnpm test` exit 0 (3 file, 8/8 test) · `pnpm exec supabase migration up` exit 0 (dua migration baru diterapkan ke DB lokal) · `pnpm db:test` exit 0 (1 file, 94 assertion) · `pnpm db:lint` exit 0 (extensions/internal/public, no schema errors) · `pnpm db:status` exit 0 (`linked_project: null`). `pnpm build` exit 0 pada checkpoint T02 sebelumnya; tidak dijalankan ulang karena perubahan follow-up hanya SQL, pgTAP, dan dokumentasi. Perintah database dan Vitest dijalankan dengan akses proses lokal karena batas child-process/Docker pada shell sandbox; tidak ada database hosted yang diakses.

Checks yang belum dijalankan beserta alasan:
`pnpm db:reset` tidak diulang setelah migration review karena akan mengganti isi database lokal yang sedang dipakai. Base migration dan seed sudah pernah lolos clean reset; dua migration follow-up berhasil diterapkan berurutan dengan `migration up`, lalu pgTAP dan DB lint dijalankan pada database tersebut.

Risiko atau blocker konkret:
Container `supabase_vector_WorkPulse` sebelumnya restart-loop dan `db:status` saat ini juga mencatat `imgproxy` serta `pooler` berhenti; PostgreSQL, API, pgTAP, dan lint yang dipakai T02 tetap berfungsi. T02 tidak bergantung pada layanan tersebut.

Langkah berikutnya:
T02 selesai. Task implementasi berikutnya sesuai tracker adalah T03 (Auth dan profil); T03 belum dimulai pada checkpoint ini.

## Checkpoint T01 (sebelumnya)

Task / tanggal / status:
T01 Bootstrap dan kontrak proyek / 14 September 2026 / DONE.

Dependensi DONE:
Tidak ada (task pertama).

Scope yang selesai:
- Git lokal pada branch `main`, tanpa commit dan tanpa remote, dengan `.gitignore`, `.editorconfig`, `.npmrc` (dependency exact).
- Single-package pnpm project (bukan monorepo) di root: `pnpm@11.19.0` via Corepack, Node 24.18.0, satu `pnpm-lock.yaml`, `save-exact` + `strict-peer-dependencies`.
- Aplikasi Next.js 16.3.5 App Router, React 19.3.0, TypeScript strict, Tailwind CSS 4.3.3 melalui `@tailwindcss/postcss`, halaman root shell tanpa data karier palsu.
- `GET /api/health`: HTTP 200, `Cache-Control: no-store`, body tetap `{"status":"ok","service":"workpulse-web","version":"0.1.0"}`, `force-dynamic`, tanpa probe dependency dan tanpa echo konfigurasi.
- Worker bootstrap satu proses di `workers/`; `pnpm worker:check` mencetak satu baris JSON lalu exit 0. Queue, lease dan job handler tetap milik T13.
- Supabase CLI 2.117.0 diinisialisasi (`supabase/config.toml`), scripts `db:start`, `db:status`, `db:stop` (tanpa `--no-backup`, volume tidak dihapus).
- `.env.example` berisi nama variabel saja tanpa nilai rahasia.
- Quality gate scripts `dev`, `start`, `lint`, `typecheck`, `test`, `test:e2e`, `build`, `worker:check`, `db:start`, `db:status`, `db:stop`.
- Unit test Vitest (halaman shell, kontrak health, output worker) dan smoke test Playwright (halaman root + `/api/health`).
- Dokumentasi: `README.md`, `docs/decisions/0001-foundation-stack.md`, `docs/verification/T01-bootstrap.md`.

File yang berubah (semua file baru, tidak ada dokumen sumber atau file pengguna yang ditimpa):
`.npmrc`, `.editorconfig`, `.gitignore`, `.env.example`, `README.md`, `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `next.config.ts`, `postcss.config.mjs`, `eslint.config.mjs`, `vitest.config.ts`, `playwright.config.ts`, `src/app/layout.tsx`, `src/app/page.tsx`, `src/app/globals.css`, `src/app/api/health/route.ts`, `workers/bootstrap.ts`, `workers/check.ts`, `tests/unit/home-page.test.ts`, `tests/unit/health-route.test.ts`, `tests/unit/worker-bootstrap.test.ts`, `tests/e2e/smoke.spec.ts`, `supabase/config.toml`, `supabase/.gitignore`, `docs/decisions/0001-foundation-stack.md`, `docs/verification/T01-bootstrap.md`, `IMPLEMENTATION_STATUS.md`. `AGENTS.md`, `Design.md`, `IMPLEMENTATION_PLAN.md` dan dokumen `.docx` tidak diubah.

Migration dan keputusan:
Belum ada migration (T02). Keputusan tercatat di `docs/decisions/0001-foundation-stack.md`: (1) `typescript` 6.0.3, bukan 7.0.2 — `typescript-eslint` menolak TS 7.0, deviasi disetujui pengguna; (2) `eslint` tetap 9.39.1 — 10.10.0 gagal dengan parser bawaan `eslint-config-next`; (3) settings pnpm 11 dipindah ke `pnpm-workspace.yaml` tanpa key `packages`; (4) `"type": "module"` pada package; (5) Tailwind hanya memuat token font, palet/tema menyusul di T04; (6) health endpoint liveness statis; (7) worker bootstrap hanya readiness check; (8) `db:stop` tidak menghapus volume.

Acceptance checklist serta bukti:
- [x] Install bersih dari lockfile — `pnpm install --frozen-lockfile` exit 0 ("Already up to date").
- [x] `pnpm lint` exit 0 tanpa warning.
- [x] `pnpm typecheck` exit 0.
- [x] `pnpm test` exit 0, 8 test lulus (3 file).
- [x] `pnpm build` exit 0; route `/` statis, `/api/health` dinamis.
- [x] Health endpoint pada production build: 200, `no-store`, `application/json`, body sesuai kontrak.
- [x] Smoke test Playwright 2/2 lulus terhadap production build.
- [x] `pnpm db:start` → `pnpm db:status` (setup running) → `pnpm db:stop`; volume `supabase_db_WorkPulse`, `supabase_storage_WorkPulse`, `supabase_edge_runtime_WorkPulse` tetap ada setelah stop.
- [x] Tidak ada `.env.local`, nilai key, credential, atau cache generated pada daftar file Git.
- [x] `AGENTS.md`, `IMPLEMENTATION_PLAN.md`, `Design.md`, dan dokumen sumber tidak diubah.
Bukti lengkap dengan perintah dan output: `docs/verification/T01-bootstrap.md`.

Perintah verifikasi dan hasil aktual:
`pnpm install --frozen-lockfile` (exit 0) · `pnpm lint` (exit 0) · `pnpm typecheck` (exit 0) · `pnpm test` (8/8 lulus) · `pnpm build` (exit 0) · `pnpm start --port 3100` + `Invoke-WebRequest /api/health` (200, `no-store`, body kontrak) · `pnpm test:e2e` (2/2 lulus) · `pnpm db:start` (exit 0) · `pnpm db:status` (exit 0, "supabase local development setup is running.") · `pnpm db:stop` (exit 0, volume tetap).

Checks yang belum dijalankan beserta alasan:
- Deployment/hosting dan Supabase hosted: di luar scope T01 dan tidak ada otorisasi atau credential.
- Integration test PostgreSQL, RLS, composite FK, concurrency, PDF: scope T02+ dan belum ada schema.
- `supabase test`/`db reset`: belum ada migration atau seed.
- Playwright hanya Chromium; viewport 360/1440, light/dark dan aksesibilitas adalah acceptance T04.
- Unit test tidak memakai DOM environment; halaman shell dirender ke static markup (`renderToStaticMarkup`). Environment DOM/jsdom belum dibutuhkan.

Risiko atau blocker konkret:
1. `eslint@9.39.1` sudah deprecated/EOL di hulu. Naik ke ESLint 10 baru bisa dilakukan setelah `eslint-config-next` mengirim parser yang kompatibel dengan scope API ESLint 10, atau setelah config berhenti memakai parser Next (berarti `typescript-eslint` menjadi dependency langsung).
2. `typescript` masih 6.0.3 karena `typescript-eslint` belum mendukung TS 7.0 (typescript-eslint#10940). Jadi TypeScript 6 tetap dipakai sampai dukungan TS ≥7.1 ada atau pola side-by-side resmi diterapkan.
3. Container `supabase_vector_WorkPulse` (log collector opsional) sempat restart loop saat stack lokal dinyalakan; stack utama dan `supabase status` tetap sehat. Perlu dipantau pada T02 saat stack dipakai untuk migration.
4. `@types/node` 24.13.4 mengikuti jalur Node 24, sedangkan patch mesin 24.18.0; tidak ada mismatch yang terdeteksi pada `pnpm typecheck`.
5. Belum ada commit Git karena identitas Git belum dikonfigurasi pada environment ini; branch `main` masih kosong tanpa remote.
6. Dependensi besar (Playwright browser, image Docker Supabase) terunduh di level mesin, bukan bagian repository.

Langkah berikutnya:
T02 Schema dasar dan tenant boundary — selesaikan lifecycle profile awal dan extension §4 rencana, buat migration `profiles`, `experiences`, `education`, `certifications`, `projects`, `skills` dengan check partial date, normalisasi skill, index, revision dan RLS, plus fixtures dua akun dan DB test harness. Jalankan Docker Desktop sebelum `pnpm db:start`.

## Format checkpoint per task

Salin format berikut ketika task dikerjakan:

```text
Task / tanggal / status:
Dependensi DONE:
Scope yang selesai:
File yang berubah:
Migration dan keputusan:
Acceptance checklist serta bukti:
Perintah verifikasi dan hasil aktual:
Checks yang belum dijalankan beserta alasan:
Risiko atau blocker konkret:
Langkah berikutnya:
```

