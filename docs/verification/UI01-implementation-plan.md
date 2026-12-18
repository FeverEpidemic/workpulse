# UI01: Rencana Implementasi Perbaikan Temuan Audit UI & Ketahanan Aksesibilitas

- **Tanggal:** 18 Desember 2026
- **Task ID:** `UI01` (Permintaan terarah pengguna pasca-audit UI dan pasca-`TS01`, di luar penomoran fitur `IMPLEMENTATION_PLAN.md` §5)
- **Acuan Spec:** [2026-12-18-ui-audit-remediation-design.md](../superpowers/specs/2026-12-18-ui-audit-remediation-design.md)
- **Acuan Desain & Sistem:** `Design.md` (§4.3, §16.1, §16.4, §17, §24, §28, §30, §31.1, §37, §42), `AGENTS.md` (*UI dan aksesibilitas*, `antislop`), `src/styles/tokens.css`, Decision 0025/0028/0029/0035/0040/0041/0042/0044/0045.
- **Prasyarat Base Branch:** Branch eksekusi `UI01` **wajib** dibuat di atas hasil `TS01` (`t3/ts01-test-suite-slimming` @ `b68f471`, atau `origin/main` setelah `TS01` di-merge) agar pelaksana memakai runner Vitest/Playwright baru yang cepat dan bebas pengotoran screenshot.

---

## 0. Aturan Eksekutor, `antislop`, & Quirk Lingkungan Lokal (Wajib Dibaca Pertama)

1. **Mode `antislop`:** Gunakan mode **`during` (`session override`)** yang telah dipilih pemilik produk. Sebelum melakukan edit pertama pada worktree eksekusi, baca langsung `.codex/skills/antislop/SKILL.md`, `.codex/skills/antislop-ui/SKILL.md`, `.codex/skills/antislop-copywriting/SKILL.md`, `.codex/skills/antislop-human/SKILL.md`, `.codex/skills/antislop-layoutmobile/SKILL.md`, dan `.codex/skills/antislop-code/SKILL.md`, lalu umumkan `antislop active: during (session override).` satu kali sebelum edit pertama sesuai aturan `AGENTS.md`.
2. **Design Read & Dials (`R-37`):**
   - App workspace (`S01` sampai `S14`): **ENERGY 1 / RHYTHM 1 / MOTION 2** (`Design.md` §16.1).
   - Landing page (`/`): **ENERGY 2 / RHYTHM 2 / MOTION 3** (`Design.md` §16.4).
   - Larangan keras `R-02` & `R-33`: **Nol em dash (`\u2014`) dan nol double-hyphen (` -- `)** pada seluruh copy UI, opsi `<select>`, komentar kode, maupun receipt dokumentasi; **dilarang keras** memodifikasi file `.css` atau `.tsx` lewat script patch otomatis (tulis langsung lewat edit terstruktur pada source code).
3. **Batas Kode yang Tidak Boleh Disentuh:**
   - **Nol perubahan** pada `supabase/migrations/`, `supabase/tests/`, `workers/`, `src/server/`, `src/domain/` (kecuali bila perlu helper murni validasi `digest` error boundary), `package.json`, dan `pnpm-lock.yaml`.
   - **Lima file snapshot ARIA terkunci (`docs/verification/T25-aria/*.aria.yml`) tidak boleh diubah.** Seluruh perbaikan DOM dirancang agar struktur semantik ARIA pada S04, S05, S08, S13, dan S14 tetap 100% kompatibel.
4. **Stack Supabase & Container Pendukung Windows:**
   - Jalankan `pnpm db:start` hanya dari checkout utama `D:\Project\WorkPulse` (tempat `supabase/.temp/*-version` berada; **jangan pernah** menjalankan `pnpm db:reset`). Jangan pernah mencetak isi `.env.local` atau `SUPABASE_SECRET_KEY`.
   - Sebelum menjalankan suite E2E, pastikan variabel `AI_AGENT` dan `ANTHROPIC_BASE_URL` dibersihkan dari environment shell, dan nyalakan `workpulse-t10-clamav` (`:13310`) serta `workpulse-t21-pdf` (`:13401`).
   - Gunakan pola build-once dari `TS01`: jalankan `pnpm test:e2e:build` satu kali setelah perubahan kode selesai, set `$env:WORKPULSE_E2E_SKIP_BUILD = "1"`, lalu jalankan project Playwright yang relevan. Biarkan `WORKPULSE_WRITE_SHOTS` tidak diset agar `git status` tetap bersih.
   - Di Windows PowerShell 5.1: jangan gunakan `&&` atau `||`, gunakan `-LiteralPath` saat membaca path yang mengandung `[id]`, dan jangan mem-pipe proses test ke `Select-Object -First`.

---

## 1. Kriteria Keberhasilan (`Acceptance Criteria`)

1. **Bebas tabrakan sticky pada `/cv` dan `/cv/preview` (Desktop & Mobile):** Saat `/cv` digulir pada `1440x900` maupun `360x800` (baik saat mobile header tersembunyi ketika scroll turun maupun saat muncul kembali ketika scroll naik), kotak `.cv-save-bar` dan `.cv-preview-column` tidak pernah bertumpuk di belakang `.workspace-topbar` atau `.workspace-mobile-header`.
2. **Deep-link anchor `/cv` terlihat utuh:** Membuka `/cv#cv-pool-achievements` atau mengikuti tautan blocker dari `/cv/preview` ke `/cv#cv-profile` / `/cv#cv-item-<id>` menempatkan elemen target di bawah `.workspace-topbar` + `.cv-save-bar` (`top >= bottom` dari `.cv-save-bar`).
3. **Token & kelas CSS lengkap di kedua tema:** `MetricsEditor` memakai `--color-border-default` (bukan `--color-border`), `.project-achievement-row` merapikan kartu achievement dan tombol `Detach` pada 1440 px dan 360 px tanpa overflow, `.ui-message` memiliki warna dasar token yang kontras serta modifier semantik eksplisit di S01/S13/S14, dan CSS mati `.workspace-quick-log-form` dihapus.
4. **Kejujuran visual `aria-disabled="true"`:** Saat ada teks belum disimpan di `/cv`, tombol `Preview and export` (`aria-disabled="true"`) menampilkan `opacity: 0.75` dan `cursor: not-allowed`, tidak berubah warna saat hover, tidak mengecil (`scale(0.97)`) saat ditekan, tetap dapat difokuskan dengan `Tab`, tetap membacakan `cv-preview-export-reason`, dan lulus kontras WCAG AA (`>= 4.5:1`) di light & dark mode.
5. **Halaman `/update-password` bersih dari pesan error palsu:** Sesi pemulihan yang valid pada `/update-password` hanya menampilkan judul, deskripsi, dan form password baru tanpa merender kalimat `auth.invalidRecovery`. Sesi tidak valid tetap dialihkan ke `/sign-in?notice=invalidRecovery`.
6. **Ergonomi `ProjectForm` & `EditProjectDialog`:** `.project-form-grid` tampil 2 kolom pada layar `>= 640px` (1 kolom di mobile) sedangkan `.project-date-grid` tetap 1 kolom; `.project-edit-dialog` berukuran `min(100% - 32px, 720px)`; pengubahan `Experience` pada proyek yang memiliki aktivitas terkait membuka panel konfirmasi inline berfokus (bukan `<Dialog>` di dalam `<Dialog>`) tanpa mengulang kalimat `project.contextWarning` dua kali.
7. **Konsistensi tanggal parsial & bebas em dash (`R-02`):** Dropdown bulan/hari di `project-form.tsx`, `foundation-editors.tsx`, dan `import-review-candidate.tsx` seluruhnya memakai `monthOptions(locale)` + `DAY_OPTIONS` dengan placeholder terlokalisasi tanpa karakter `\u2014`, serta menyembunyikan bagian tanggal yang tidak dipakai oleh `precision`.
8. **Tata letak Filter Achievements & Dashboard rapi:** Filter `/achievements` tidak lagi menyisakan kolom grid kosong; `.dashboard-row:hover span` menggarisbawahi judul saat hover; baris `Current projects` di Dashboard memakai lebar satu kolom penuh; dan `DashboardLoading` memakai struktur satu kolom yang selaras dengan `DashboardView`.
9. **Target sentuh `>= 44 x 44 px` di seluruh kontrol audit (`R-03`):** Tombol hapus skill (`SkillTags`), tombol ganti mode di `/sign-in`, `.cv-pool summary` (tetap menampilkan segitiga disclosure native), `.import-excerpt summary`, `.import-radio`, `.import-checkbox`, dan `.landing-text-link` semuanya berukuran terukur `height >= 44px` pada viewport `360px` tanpa merusak 5 file `T25-aria/*.aria.yml`.
10. **Hierarki S12 & Error Boundary:** Di `/settings/profile`, seksi `Career Records` tampil di atas kartu privasi/penghapusan akun (`AiConsentCard` dan `DeleteAccountCard`); `src/app/(workspace)/error.tsx` dan `src/app/error.tsx` menangkap error render tak terduga dengan UI terlokalisasi yang aman (tanpa membocorkan `error.message`) dan tombol `Retry` (`reset()`).
11. **Regresi penuh & `antislop` Delivery Gate:** Seluruh gate (`lint`, `typecheck`, `test`, `test:storybook`, `ops:verify-docs`, `build`, `e2e` semua project, `ops:check`) lulus `exit 0` tanpa mengubah `T25-aria/*.aria.yml`, disertai laporan **PASS/FAIL `antislop` Delivery Gate** lengkap.

---

## 2. Matriks Kepemilikan File

| Aksi | File | Workstream |
| --- | --- | --- |
| Modify | `src/app/globals.css` | A1, A2, B2, B3, B4, C2, C3, D1, D2, D3 |
| Modify | `src/i18n/messages.ts` | C3 (`profile.selectMonth`, `profile.selectDay`), D5 (bila perlu judul ringkas fallback error) |
| Modify | `src/features/achievement/metrics-editor.tsx` | B1 (`--color-border-default`) |
| Modify | `src/features/achievement/skill-tags.tsx` | D3 (kelas `.skill-tag-chip` & `.skill-tag-remove`, struktur DOM tetap) |
| Modify | `src/features/auth/sign-in-client.tsx` | B3 (`ui-message--warning`), D3 (`.auth-inline-button` 44px) |
| Modify | `src/app/update-password/page.tsx` | C1 (hapus `<p>{t(locale, "auth.invalidRecovery")}</p>`) |
| Modify | `src/features/cv/cv-builder.tsx` | B3 (`ui-message--info`, `ui-message--warning`) |
| Modify | `src/features/cv/cv-export-page.tsx` | B3 (`ui-message--info`, sederhanakan `StateIcon`) |
| Modify | `src/features/project/project-form.tsx` | C2 (panel konfirmasi konteks inline non-nested, tanpa teks ganda), C3 (opsi tanpa em dash) |
| Modify | `src/features/profile/foundation-editors.tsx` | C3 (opsi bulan/hari tanpa em dash) |
| Modify | `src/features/import/import-review-candidate.tsx` | C3 (selaraskan `PartialDateEditor` ke `monthOptions` + `DAY_OPTIONS`) |
| Modify | `src/features/profile/profile-workspace.tsx` | D4 (`Career Records` di atas `AiConsentCard` + `DeleteAccountCard`) |
| Modify | `src/app/(workspace)/achievements/page.tsx` | D1 (`workspace-filter-form--single`) |
| Modify | `src/app/(workspace)/dashboard/loading.tsx` | D2 (skeleton 1 kolom selaras `DashboardView`) |
| Create | `src/components/ui/route-error-fallback.tsx` | D5 (komponen fallback error terlokalisasi & aman) |
| Create | `src/app/(workspace)/error.tsx` | D5 (error boundary workspace) |
| Create | `src/app/error.tsx` | D5 (error boundary root non-workspace) |
| Modify | `tests/unit/*` & `tests/e2e/*` (hanya penambahan cakupan regresi `UI01` dan penyesuaian selector tanggal S03 bila ada) | Verifikasi |

*(Catatan: `Design.md` dan `AGENTS.md` tidak perlu diubah kecuali ditemukan ketidaksinkronan dokumentasi; bila salah satu diubah, salinannya di `docs/` wajib tetap identik byte-for-byte.)*

---

## 3. Kontrak Detail Komponen Penting

### 3.1 Panel Konfirmasi Konteks Inline di `ProjectForm` (Menggantikan Nested `<Dialog>`)

- Saat `isEditing && linkedActivityCount > 0 && experienceChanged && !contextConfirmed.current` pada `onSubmitCapture`:
  - `event.preventDefault()`; set `setContextConfirmOpen(true)`; pindahkan fokus ke kontainer/judul panel konfirmasi (`tabIndex={-1}`) menggunakan `requestAnimationFrame`.
  - Jika pengguna mengubah kembali dropdown `experience_id` ke nilai awal `project.experience_id`, otomatis tutup `setContextConfirmOpen(false)`.
  - Render tepat di atas blok tombol submit:
    ```tsx
    {contextConfirmOpen ? (
      <section
        ref={contextConfirmRef}
        tabIndex={-1}
        role="region"
        aria-labelledby={`${formId}-context-warning-title`}
        className="ui-message ui-message--warning space-y-3"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            setContextConfirmOpen(false);
          }
        }}
      >
        <p id={`${formId}-context-warning-title`} className="font-semibold">
          {t(locale, "project.contextWarning", { count: linkedActivityCount })}
        </p>
        <p>{t(locale, "project.contextWarningDescription")}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => setContextConfirmOpen(false)}>
            {t(locale, "common.cancel")}
          </Button>
          <Button type="button" variant="primary" onClick={confirmContextChange}>
            {t(locale, "project.contextConfirm")}
          </Button>
        </div>
      </section>
    ) : null}
    ```
  - Perhatikan `event.stopPropagation()` saat `Escape` ditekan di dalam panel konfirmasi: ini menutup panel konfirmasi terlebih dahulu tanpa menutup `EditProjectDialog` induknya!

### 3.2 `PartialDateEditor` pada `import-review-candidate.tsx`

- Gunakan `monthOptions(locale)` dan `DAY_OPTIONS` dari `@/domain/dates/date-part-options`.
- Pertahankan `id={id}` pada `<Select>` `precision` (agar link error summary `#${itemId}-${field.name}` di S03 tetap memfokuskan kontrol pertama!).
- Render `year` (`<Input inputMode="numeric" maxLength={4}>`) hanya bila `parts.precision !== "unknown"`, `month` (`<Select>` dengan `<option value="">{t(locale, "profile.selectMonth")}</option>`) hanya bila `parts.precision === "month" || parts.precision === "day"`, dan `day` (`<Select>` dengan `<option value="">{t(locale, "profile.selectDay")}</option>`) hanya bila `parts.precision === "day"`.
- Saat `precision` diturunkan (mis. dari `day` ke `year`), bersihkan bagian yang tidak relevan sebelum memanggil `normalizePartialDate` sehingga kandidat langsung valid tanpa perlu menghapus angka bulan/hari lama secara manual.

### 3.3 `RouteErrorFallback` (`error.tsx`)

- Hanya menerima `{ error: Error & { digest?: string }; reset: () => void; homeHref: "/dashboard" | "/" }`.
- Validasi `const safeId = typeof error.digest === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(error.digest) ? error.digest : undefined;`.
- **Dilarang keras** merender `error.message`, `error.stack`, atau mencatatnya ke endpoint eksternal.
- Baca bahasa dari `typeof document !== "undefined" && document.documentElement.lang === "id" ? "id" : "en"` menggunakan `useSyncExternalStore` atau default `"en"` yang sinkron agar bebas mismatch hidrasi.

---

## 4. Urutan Eksekusi Bertahap (Phased Execution)

Setiap fase diakhiri dengan verifikasi terukur, penulisan receipt `docs/verification/UI01-phaseN-*.md`, dan commit terpisah di branch worktree `UI01`.

### Fase 0: Baseline & Pre-flight Check (Read-Only + Pengumuman `antislop`)

- [ ] Pastikan branch `UI01` dibuat di atas commit hasil `TS01` (`b68f471` atau `origin/main` yang sudah memuat `TS01`).
- [ ] Baca keenam file skill `.codex/skills/antislop*/SKILL.md` sesuai `AGENTS.md`.
- [ ] Jalankan baseline cepat: `pnpm lint`, `pnpm typecheck`, `pnpm test`, dan `pnpm ops:verify-docs`.
- [ ] Tulis receipt singkat `docs/verification/UI01-phase0-baseline.md` (catat base commit SHA, Design Read & Dials, serta hasil baseline). Umumkan `antislop active: during (session override).` sebelum edit pertama Fase 1.

### Fase 1: Token, Notice Semantik, `aria-disabled`, Sticky Layering & Anchor Scroll (Workstream A & B)

- [ ] Terapkan `--workspace-sticky-offset` pada `.workspace-layout` (desktop `72px`, mobile `52px` / `0px` via `:has()`), perbarui `.cv-save-bar` dan `.cv-preview-column`, serta tambahkan `scroll-margin-top` pada target anchor `/cv` dan `.profile-record-anchor` (Workstream A1 & A2).
- [ ] Perbaiki `--color-border-default` di `metrics-editor.tsx` (B1), definisikan `.project-achievement-row` di `globals.css` (B2), tambahkan warna dasar netral `.ui-message` + modifier semantik di `cv-builder.tsx`, `cv-export-page.tsx`, dan `sign-in-client.tsx` serta hapus `.workspace-quick-log-form` dan cabang mati `StateIcon` (B3).
- [ ] Promosikan aturan `[aria-disabled="true"]` ke primitif tombol di `globals.css` dan kunci `:hover` / `:active` dengan `:not(:disabled):not([aria-disabled="true"])` (B4).
- [ ] Tambahkan unit test pada `tests/unit/cv-builder-ui.test.tsx` / `tests/unit/cv-export-ui.test.tsx` untuk memastikan kelas modifier `.ui-message--info` / `.ui-message--warning` terpasang dan `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:storybook` lulus hijau.
- [ ] Tulis receipt `docs/verification/UI01-phase1-tokens-sticky.md` dan commit.

### Fase 2: Perbaikan `/update-password`, Ergonomi `ProjectForm`, Tanggal Parsial S03 & Bebas Em Dash (Workstream C)

- [ ] Hapus teks `auth.invalidRecovery` dari `src/app/update-password/page.tsx:31` (C1).
- [ ] Pisahkan `.project-form-grid` (2 kolom `>= 640px`) dari `.project-date-grid` (1 kolom), set lebar `.project-edit-dialog` ke `720px`, dan ganti nested `<Dialog>` konfirmasi konteks di `src/features/project/project-form.tsx` dengan panel konfirmasi inline berfokus tanpa duplikasi teks (C2).
- [ ] Tambahkan `profile.selectMonth` & `profile.selectDay` di `src/i18n/messages.ts` (tanpa em dash), ganti `<option value="">\u2014</option>` di `project-form.tsx` dan `foundation-editors.tsx`, serta selaraskan `PartialDateEditor` di `src/features/import/import-review-candidate.tsx` menggunakan `monthOptions` dan `DAY_OPTIONS` (C3).
- [ ] Tambahkan/perbarui unit test di `tests/unit/auth-ui.test.tsx`, `tests/unit/project-domain.test.ts` (atau unit UI form proyek), `tests/unit/import-ui.test.tsx`, dan `tests/unit/i18n.test.ts` (tambahkan pemeriksaan anti-em-dash pada `profile.selectMonth` & `profile.selectDay`).
- [ ] Jalankan `pnpm lint`, `pnpm typecheck`, `pnpm test`, dan pastikan `Select-String -Pattern "\u2014"` pada file yang diubah menghasilkan `0` kecocokan.
- [ ] Tulis receipt `docs/verification/UI01-phase2-forms-dates.md` dan commit.

### Fase 3: Grid Filter, Dashboard, Target Sentuh 44px, Hierarki S12 & Error Boundaries (Workstream D)

- [ ] Terapkan `workspace-filter-form--single` pada `src/app/(workspace)/achievements/page.tsx` dan `globals.css` (D1).
- [ ] Perbaiki `.dashboard-row:hover span`, `.dashboard-row:not(:has(> time))`, dan selaraskan skeleton 1 kolom di `src/app/(workspace)/dashboard/loading.tsx` (D2).
- [ ] Naikkan seluruh target sentuh pada `SkillTags`, tombol inline `/sign-in`, `.cv-pool summary`, `.import-excerpt summary`, `.import-radio`, `.import-checkbox`, dan `.landing-text-link` menjadi `>= 44px` tanpa mengubah struktur ARIA snapshot `T25-aria/*.aria.yml` (D3).
- [ ] Susun ulang `src/features/profile/profile-workspace.tsx` sehingga `Career Records` berada di atas `AiConsentCard` dan `DeleteAccountCard` (D4).
- [ ] Buat `src/components/ui/route-error-fallback.tsx`, `src/app/(workspace)/error.tsx`, dan `src/app/error.tsx` beserta unit test di `tests/unit/` yang memverifikasi `error.message` rahasia tidak pernah bocor ke HTML dan tombol `Retry` memanggil `reset()` (D5).
- [ ] Jalankan `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:storybook`, dan `pnpm build`.
- [ ] Tulis receipt `docs/verification/UI01-phase3-layout-touch-resilience.md` dan commit.

### Fase 4: Verifikasi Browser E2E, Sticky Geometry, Tap Targets & `antislop` Delivery Gate

- [ ] Tambahkan pengujian regresi E2E terarah (di spec terkait yang sudah ada, tanpa membuat file config baru):
  - Di `tests/e2e/cv-builder.spec.ts`: verifikasi bahwa saat `/cv` digulir pada `1440x900` dan `360x800` (termasuk setelah scroll naik sedikit ketika `.workspace-mobile-header` tampil), `.cv-save-bar` tidak bertumpuk dengan header (`saveBar.top >= header.bottom`), dan saat draft kotor, tombol `Preview and export` memiliki `aria-disabled="true"` dengan `opacity: "0.75"` dan tidak mengecil saat ditekan.
  - Di `tests/e2e/projects-ui.spec.ts`: verifikasi edit `Experience` pada proyek beraktivitas di dalam `EditProjectDialog` menampilkan panel konfirmasi inline tunggal (hanya 1 `<dialog open>` di halaman, teks `contextWarning` tampil 1 kali, `Escape` menutup panel konfirmasi tanpa menutup dialog edit).
  - Di `tests/e2e/release-a11y.spec.ts` atau spec terkait: pastikan `SkillTags` remove button, `.cv-pool summary`, `.import-radio`, dan tombol mode `/sign-in` memiliki tinggi `>= 44px` di `360px`.
- [ ] Jalankan `pnpm test:e2e:build` satu kali, set `$env:WORKPULSE_E2E_SKIP_BUILD = "1"`, lalu jalankan seluruh project E2E:
  - `pnpm test:e2e` (`smoke`)
  - `pnpm test:e2e:core`
  - `pnpm test:e2e:assisted`
  - `pnpm test:e2e:cv`
  - `pnpm test:e2e:account`
  - `pnpm test:e2e:release` (memverifikasi Axe light/dark 360/1440 px, zoom 200%, 5 snapshot `T25-aria/*.aria.yml`, mobile tab bar, motion, dan landing `360/768/1440`)
  - `pnpm test:e2e:auth-google`
- [ ] Jalankan `pnpm ops:check` (wajib semua 8 metrik `0`) dan verifikasi `git status --short` bersih (tidak ada screenshot atau `.aria.yml` yang berubah).
- [ ] Jalankan pemeriksaan klik/interaksi elemen demi elemen (`antislop` `R-35`) dan susun laporan lengkap **PASS/FAIL `antislop` Delivery Gate** (Block 1 Hard Gate, Block 2 Purpose-Gate, Block 3 Liveliness, Block 4 Craftsmanship & Quality Locks + checklist UI, Copywriting, Human, Layoutmobile) di dalam receipt `docs/verification/UI01-phase4-e2e-delivery-gate.md`. Commit.
- [ ] **STOP: Minta Gate Review read-only (§6). Jangan menulis Fase 5 closeout atau mengklaim `UI01` DONE sebelum Gate Review lulus.**

### Fase 5: Closeout Decision & Ringkasan Verifikasi (Setelah Gate Review PASS)

- [ ] Cek nomor decision terakhir di `docs/decisions/` (perkiraan `0046-ui01-audit-remediation.md`), tulis keputusan arsitektur UI, token/sticky offset, penyatuan tanggal parsial, serta bukti kontras & ukuran target sentuh.
- [ ] Tulis ringkasan bukti acceptance di `docs/verification/UI01-audit-remediation.md`.
- [ ] Commit dokumen closeout (tanpa push atau membuka PR kecuali diminta pemilik produk).

---

## 5. Stop Conditions

Berhenti seketika dan laporkan ke pemilik produk (jangan berimprovisasi) apabila:

1. Salah satu dari 5 file snapshot ARIA terkunci (`docs/verification/T25-aria/*.aria.yml`) gagal pada `pnpm test:e2e:release`: jangan menjalankan `WORKPULSE_RELEASE_WRITE_ARIA=1` untuk menimpa snapshot tanpa persetujuan eksplisit; periksa apakah perubahan kelas/elemen tidak sengaja mengubah role atau accessible name.
2. Perbaikan `PartialDateEditor` di S03 memerlukan perubahan pada kontrak RPC `update_import_item` / `validate_import_batch` atau struktur payload JSON di database (seharusnya murni memetakan UI ke `normalizePartialDate` yang sudah ada).
3. Salah satu item pada `antislop` Delivery Gate menghasilkan **FAIL** yang tidak dapat diselesaikan tanpa mengubah arah desain di `Design.md` atau melanggar keputusan produk sebelumnya (seperti Decision 0035 atau Decision 0044).
4. `pnpm ops:check` melaporkan nilai non-nol pasca-E2E yang tidak bersih setelah teardown standar.

---

## 6. Gate Review Checklist (Read-Only)

Reviewer memeriksa di worktree bersih setelah Fase 4 tanpa mengedit file:

- [ ] Receipt `UI01-phase0` sampai `UI01-phase4` lengkap dengan hasil aktual, pengukuran piksel/kontras, dan laporan **PASS/FAIL `antislop` Delivery Gate** yang bersih (nol FAIL, bukti klik per elemen `R-35` tercatat).
- [ ] `git diff <base>..HEAD -- supabase/ workers/ src/server/ package.json pnpm-lock.yaml docs/verification/T25-aria/` menghasilkan **0 baris**.
- [ ] Pencarian karakter em dash `\u2014` dan ` -- ` pada seluruh baris tambahan (`+`) di `git diff <base>..HEAD` menghasilkan **0 pelanggaran `R-02`**.
- [ ] Audit kode `error.tsx` / `route-error-fallback.tsx`: pastikan `error.message` dan `error.stack` tidak pernah dirender ke DOM atau dicatat ke console browser.
- [ ] Audit CSS sticky & `aria-disabled`: pastikan `opacity: 0.75` menjaga kontras AA di kedua tema, `:active` tidak men-trigger `scale(0.97)` pada tombol `aria-disabled="true"`, dan `<summary>` masih menampilkan segitiga disclosure bawaan (`align-content: center`, bukan `display: flex`).
- [ ] Jalankan ulang mandiri: `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:storybook`, `pnpm build`, `pnpm test:e2e:cv`, `pnpm test:e2e:release`, dan `pnpm ops:check`.
- [ ] Pastikan `git status --short` tetap bersih seusai `pnpm test:e2e:release`.
- [ ] Berikan temuan P0 sampai P3 dan verdict (`PASS` bila tanpa P0 sampai P2).

---

## 7. Fokus Review (Risiko Invariant Tersembunyi)

1. **Segitiga disclosure `<summary>` hilang karena `display: flex`:** Di Chromium, memberi `display: flex` pada elemen `<summary>` menghilangkan pseudo-element `::-webkit-details-marker` / `::marker` sehingga pengguna tidak tahu elemen tersebut dapat dibuka. Wajib memakai `min-height: var(--touch-target-min); align-content: center;` (seperti `.activity-details-disclosure summary` di `globals.css:700`).
2. **Kebocoran `Escape` dari konfirmasi konteks ke `EditProjectDialog`:** Saat panel konfirmasi perubahan `Experience` terbuka di dalam modal `EditProjectDialog`, menekan `Escape` pada fokus di dalam panel konfirmasi harus memanggil `event.stopPropagation()` agar hanya membatalkan konfirmasi konteks tanpa membuang seluruh dialog edit proyek.
3. **Kontras efektif elemen `aria-disabled="true"` di Axe:** Berbeda dari atribut HTML `disabled` murni yang dikecualikan WCAG, elemen dengan `aria-disabled="true"` tetap diaudit kontrasnya oleh `axe-core`. Jangan menurunkan `opacity` di bawah `0.75` tanpa memverifikasi rasio kontras warna terblending terhadap permukaan latar di light dan dark mode.
4. **Kebocoran detail internal pada `error.tsx`:** Dalam mode produksi maupun pengembangan, `error.message` dari Server Component atau route dapat memuat nama tabel/parameter bila tidak difilter. Komponen `error.tsx` hanya boleh merender copy kamus `i18n` statis dan `error.digest` alfanumerik yang tervalidasi.
5. **Kompatibilitas draft tanggal parsial S03 saat ganti `precision`:** Ketika kandidat hasil ekstraksi CV memiliki `start_date: "2021-06-15"` dengan `start_precision: "year"`, pastikan state awal `PartialDateEditor` tidak mengirim bulan `"6"` atau hari `"15"` ke `normalizePartialDate`, dan perubahan `precision` di UI segera memicu penyimpanan draft kandidat sebagaimana input teks sebelumnya.
