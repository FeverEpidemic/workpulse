# UI01: Perbaikan Temuan Audit UI, Konsistensi Token, Ergonomi Form, dan Ketahanan Aksesibilitas

- **Tanggal:** 18 Desember 2026
- **Status:** Draft Spec (menunggu persetujuan pemilik produk sebelum perubahan kode)
- **Lingkup:** Perbaikan terarah atas cacat visual, tabrakan layer sticky, token/kelas CSS yang hilang, state `aria-disabled` yang menipu, copy pemulihan password yang keliru, dialog bersarang pada form proyek, kesenjangan editor tanggal parsial, ukuran target sentuh mobile (`>= 44px`), hierarki halaman profil S12, dan `error.tsx` boundary pada App Router.
- **Batas Perubahan:** Tanpa migration database (parity tetap 38), tanpa RPC baru, tanpa perubahan kontrak API/worker, tanpa dependency baru, dan tanpa penambahan fitur di luar batas MVP v0.1 (`AGENTS.md`).

---

## 1. Design Read, Dials, dan Alasan Keputusan Visual (`antislop` R-31 & R-37)

- **Design Read (Workspace App `S01` sampai `S14`):**
  > Reading this as: workspace karier privat berbasis web dan mobile web untuk pekerja profesional individu, dengan bahasa visual muted-sage editorial yang tenang dari `Design.md`, dial **ENERGY 1 / RHYTHM 1 / MOTION 2**.
- **Design Read (Public Landing `/` pada penyesuaian margin target sentuh):**
  > Reading this as: halaman pendaratan publik untuk calon peserta pilot, dengan bahasa permukaan hangat dan contoh UI asli dari `Design.md` bagian 16.4, dial **ENERGY 2 / RHYTHM 2 / MOTION 3**.
- **Aset Visual (`R-23`):** `UI01` tidak membuat logo, ilustrasi, ikon, avatar, statistik, testimoni, atau tujuan navigasi baru. Seluruh perbaikan memakai token `src/styles/tokens.css` dan komponen yang sudah ada di `src/components/ui/` (`Design.md` bagian 42).

### Tabel Alasan Satu Baris (`R-31`)

| Keputusan | Alasan Satu Baris |
| --- | --- |
| Offset sticky `--workspace-sticky-offset` (`72px` desktop, `52px`/`0px` mobile) untuk `.cv-save-bar` dan `.cv-preview-column` | Menjaga bar simpan dan pratinjau CV tetap terlihat utuh di bawah topbar desktop maupun mobile header tanpa pernah tertutup saat scroll. |
| `--shadow-sm` pada `.cv-save-bar` (`R-12`) | Memisahkan toolbar simpan yang mengambang dari panel form CV yang bergulir tepat di bawahnya pada permukaan warna yang sama (`--color-bg-surface`). |
| Gaya dasar netral `.ui-message` (`--color-border-strong`, `--color-bg-subtle`, `--color-text-primary`) ditambah varian eksplisit `ui-message--info` / `ui-message--warning` | Mencegah border hitam/putih `currentColor` mentah pada pemberitahuan status sekaligus menjaga rasio kontras teks di atas `5.8:1` pada kedua tema. |
| Aturan `[aria-disabled="true"]` pada primitif tombol (`opacity: 0.75`, `cursor: not-allowed`, tanpa efek hover atau tekan `scale(0.97)`) | Memberi sinyal visual nonaktif yang jujur sambil mempertahankan fokus keyboard untuk pembacaan alasan `aria-describedby` dan kontras `>= 7.2:1`. |
| Pemisahan `.project-form-grid` (2 kolom `>= 640px`) dari `.project-date-grid` (1 kolom) dan lebar dialog `720px` | Mengembalikan grid metadata ringkas dua kolom yang terhapus tidak sengaja pada commit `8f01064` sambil menjaga dropdown bulan tanggal tetap lapang. |
| Penggantian `<Dialog>` konfirmasi konteks bersarang di `ProjectForm` dengan panel konfirmasi inline berfokus (`role="region"`) | Menghindari tumpukan dua modal `<dialog>` beserta backdrop ganda saat pengguna mengedit proyek dari dalam `EditProjectDialog`. |
| Penyatuan editor tanggal parsial S03 (`import-review-candidate.tsx`) ke dropdown bulan terlokalisasi + hari `1..31` dan opsi placeholder tanpa em dash | Menyamakan perilaku tanggal parsial di seluruh produk (S03, S09/S10, S12) serta menghapus karakter em dash literal dari kontrol form (`R-02`). |
| Penataan ulang S12 (`profile-workspace.tsx`) agar `Career Records` berada di atas `AiConsentCard` dan `DeleteAccountCard` | Menempatkan pekerjaan utama pengguna (riwayat kerja, pendidikan, sertifikasi, skill) sebelum zona pengaturan privasi dan penghapusan akun permanen. |
| Penambahan `src/app/(workspace)/error.tsx` dan `src/app/error.tsx` berbasis `Card`, `InlineError`, dan `Button` | Memenuhi syarat state error (`R-27`, `C-4`) tanpa membocorkan pesan exception internal dan tanpa menghilangkan navigasi workspace saat terjadi kegagalan render tak terduga. |

---

## 2. Keputusan Desain Lama yang Sengaja Dipertahankan (Bukan Bug)

Dua pengamatan awal dikecualikan dari perubahan perilaku setelah diverifikasi terhadap dokumen keputusan dan suite E2E:

1. **Tombol `More` (`Menu lainnya`) pada mobile header hanya muncul di `/settings/profile` (`src/components/layout/mobile-header.tsx:45`):**
   - Ini adalah kontrak eksplisit **Decision 0035 butir 5** dan **`Design.md` bagian 4.3** (*"Achievements, Timeline, CV, theme and sign out live in a labelled More sheet opened from the Profile header"*), serta dikunci oleh `tests/e2e/mobile-tab-bar.spec.ts:357-386` (termasuk pengembalian fokus dan penyembunyian header saat pindah ke `/timeline`). Tidak diubah tanpa keputusan produk baru.
2. **Sticky `.import-review-aside` di `/imports/[id]/review` (`src/app/globals.css:2533`):**
   - Halaman S03 berada di luar route group `(workspace)` (`src/app/imports/[id]/review/page.tsx:19`) sehingga tidak memiliki `.workspace-topbar` sticky. Nilai `top: var(--space-4)` pada S03 sudah tepat dan tidak disentuh.

---

## 3. Rincian Masalah & Spesifikasi Perbaikan per Workstream

### 3.1 Workstream A: Layering Sticky & Anchor Scroll di Workspace (`S13`, `S14`)

**A1. Tabrakan sticky `.cv-save-bar` dan `.cv-preview-column` dengan topbar/mobile header**
- **Akar masalah:** Di `src/app/globals.css`, `.workspace-topbar` memakai `position: sticky; top: 0; min-height: 72px; z-index: 20` (baris 395), sedangkan `.cv-save-bar` memakai `position: sticky; top: 0; z-index: 5` (baris 2754) dan `.cv-preview-column` memakai `position: sticky; top: var(--space-4)` (baris 2741). Saat halaman `/cv` atau `/cv/preview` digulir pada desktop, `.cv-save-bar` dan bagian atas pratinjau CV masuk ke balik `.workspace-topbar`. Pada mobile (`<= 880px`), saat pengguna menggulir sedikit ke atas, `.workspace-mobile-header` (`height: 52px; z-index: 30`, baris 1185) turun menutupi `.cv-save-bar`.
- **Spesifikasi solusi:**
  1. Definisikan variabel layout `--workspace-sticky-offset: 72px;` pada `.workspace-layout` untuk desktop (`> 880px`).
  2. Di `@media (max-width: 880px)`, set `.workspace-layout { --workspace-sticky-offset: 52px; }` dan `.workspace-layout:has(.workspace-mobile-header[data-hidden="true"]:not(:focus-within)) { --workspace-sticky-offset: 0px; }`.
  3. Ubah `.cv-save-bar` menjadi `top: calc(var(--workspace-sticky-offset, 0px) + var(--space-2)); z-index: 15; box-shadow: var(--shadow-sm); transition: top var(--motion-normal) var(--ease-out);` (dengan `transition: none` di bawah `@media (prefers-reduced-motion: reduce)`).
  4. Di `@media (min-width: 1024px)`, ubah `.cv-preview-column` menjadi `top: calc(var(--workspace-sticky-offset, 0px) + var(--space-4)); max-height: calc(100dvh - var(--workspace-sticky-offset, 0px) - var(--space-8));`.

**A2. Target hash/deep-link tertutup header sticky pada `/cv`**
- **Akar masalah:** Navigasi dari Dashboard (`/cv#cv-pool-achievements`, `cv-builder.tsx:155`) serta tautan blocker dari `/cv/preview` (`/cv#cv-profile`, `/cv#cv-item-<id>`, `/cv#cv-section-<key>`) memakai `scrollIntoView({ block: "start" })` dengan `html { scroll-padding-top: var(--space-4) }`, sehingga judul elemen target berhenti di belakang topbar dan `.cv-save-bar`.
- **Spesifikasi solusi:** Tambahkan `scroll-margin-top: calc(var(--workspace-sticky-offset, 72px) + 5.5rem);` pada `#cv-pool-achievements`, `#cv-profile`, `[id^="cv-item-"]`, dan `[id^="cv-section-"]` (serta selaraskan `.profile-record-anchor` di S12 menjadi `calc(var(--workspace-sticky-offset, 72px) + var(--space-6))`).

---

### 3.2 Workstream B: Token & Kelas CSS Hilang, Notice Semantik, dan Visual `aria-disabled`

**B1. Token `--color-border` tidak terdefinisi pada `MetricsEditor`**
- **Lokasi:** `src/features/achievement/metrics-editor.tsx:37`.
- **Spesifikasi solusi:** Ganti `border-[var(--color-border)]` dengan `border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]` sehingga batas kelompok metrik mengikuti palet light/dark `tokens.css`.

**B2. Kelas `.project-achievement-row` belum didefinisikan pada `ProjectDetail`**
- **Lokasi:** `src/features/project/project-detail.tsx:449`, `src/app/globals.css:1019`.
- **Spesifikasi solusi:** Definisikan `.project-achievement-row` di `src/app/globals.css`: pada desktop (`> 880px`) `display: grid; grid-template-columns: minmax(0, 1fr) auto; align-items: center; gap: var(--space-3);`, dan pada `@media (max-width: 880px)` menumpuk `grid-template-columns: minmax(0, 1fr);` dengan tombol `Detach` selebar kontainer seperti `.project-activity-row`.

**B3. Notice `.ui-message` tanpa modifier semantik dan alert warna hardcoded di `SignInClient`**
- **Lokasi:** `src/app/globals.css:1365`, `src/features/cv/cv-builder.tsx:549, 551`, `src/features/cv/cv-export-page.tsx:383`, `src/features/auth/sign-in-client.tsx:81`.
- **Spesifikasi solusi:**
  1. Lengkapi `.ui-message` dasar di `globals.css` dengan fallback token netral: `border-color: var(--color-border-strong); background: var(--color-bg-subtle); color: var(--color-text-primary);` (kontras `14.87:1` light, `14.43:1` dark).
  2. Tambahkan kelas semantik eksplisit: `ui-message ui-message--info` pada `cv-info-notice` (`cv-builder.tsx:549`) dan notice info S14 (`cv-export-page.tsx:383`), serta `ui-message ui-message--warning` pada `cv-dropped-notice` (`cv-builder.tsx:551`) dan notice `auth.notConfigured` (`sign-in-client.tsx:81`, menggantikan kelas Tailwind hardcoded `bg-amber-50 ...`).
  3. Bersihkan aturan mati `.workspace-quick-log-form` di `globals.css:604-607` (komponen memakai `.workspace-activity-form`) dan cabang `queued`/`running` yang tak terjangkau pada `StateIcon` di `cv-export-page.tsx:62-70`.

**B4. Tombol `aria-disabled="true"` pada `/cv` terlihat aktif dan memicu animasi tekan**
- **Lokasi:** `src/features/cv/cv-preview.tsx:39`, `src/app/globals.css:169, 180, 190, 1340, 1343-1348, 2942, 3188`.
- **Spesifikasi solusi:**
  1. Pindahkan perlakuan `[aria-disabled="true"]` ke level primitif tombol di `globals.css`:
     `.button-primary[aria-disabled="true"], .button-secondary[aria-disabled="true"], .button-danger[aria-disabled="true"], .ui-button-ghost[aria-disabled="true"] { cursor: not-allowed; opacity: 0.75; }`.
  2. Perbarui selector `:hover` dan `:active` tombol menjadi `:not(:disabled):not([aria-disabled="true"])` agar tombol `aria-disabled="true"` tidak berubah warna saat di-hover dan tidak mengecil `scale(0.97)` saat diklik.
  3. Pada `opacity: 0.75`, kontras efektif teks `.button-secondary` di atas `--color-bg-surface` adalah `7.25:1` (light) dan `9.55:1` (dark), lulus ketat WCAG AA `4.5:1` (`R-25`) sekaligus konsisten dengan nilai `0.75` yang sudah lulus Axe di `.cv-pool` dan `.cv-export-page`.
  4. Tambahkan `onClick={(event) => event.preventDefault()}` eksplisit atau biarkan `<button type="button">` inert sambil menjaga fokus keyboard dan pembacaan `aria-describedby={reasonId}`.

---

### 3.3 Workstream C: Perbaikan Alur, Copy Menyesatkan, Dialog Proyek, dan Tanggal Parsial (`R-02`, `R-26`, `C-2`)

**C1. Teks `auth.invalidRecovery` selalu tampil pada sesi `/update-password` yang valid**
- **Lokasi:** `src/app/update-password/page.tsx:31`.
- **Akar masalah:** Baris 14 sampai 20 sudah memvalidasi cookie `wp-recovery-flow` dan bukti `hasRecentRecoveryProof(amr)`, lalu mengalihkan sesi tidak valid ke `/sign-in?notice=invalidRecovery`. Namun baris 31 tetap merender `{t(locale, "auth.invalidRecovery")}` di bawah form reset password yang sah.
- **Spesifikasi solusi:** Hapus baris `<p className="text-xs text-[var(--wp-muted)]">{t(locale, "auth.invalidRecovery")}</p>` dari `src/app/update-password/page.tsx:31`. Kunci kamus `auth.invalidRecovery` tetap dipertahankan karena dipakai oleh `/sign-in?notice=invalidRecovery`.

**C2. Grid `ProjectForm`, lebar `EditProjectDialog`, dialog bersarang, dan duplikasi teks `project.contextWarning`**
- **Lokasi:** `src/app/globals.css:977, 1072`, `src/features/project/project-form.tsx:270-274, 357-363`.
- **Spesifikasi solusi:**
  1. Pisahkan aturan CSS `.project-form-grid` dan `.project-date-grid`: pada layar `> 880px` (atau `@media (min-width: 640px)`), `.project-form-grid` (`Title`, `Status`, `Experience`, `Role`) memakai `grid-template-columns: repeat(2, minmax(0, 1fr))` dan kembali ke `1fr` di mobile; `.project-date-grid` tetap `minmax(0, 1fr)` agar pemilih tanggal parsial memiliki ruang horizontal penuh. Set `.ui-dialog.project-edit-dialog` ke `width: min(100% - 32px, 720px)`.
  2. Ganti `<Dialog open={contextDialogOpen} ...>` di bagian bawah `ProjectForm` dengan panel konfirmasi inline `role="region"` ber-`aria-labelledby` (difokuskan ke judul/tombol batal saat muncul, dapat ditutup dengan `Cancel` atau tombol `Escape` lokal) tepat di atas bar aksi simpan `ProjectForm`. Panel ini menampilkan **satu** judul (`project.contextWarning` dengan `{count}`) dan **satu** penjelasan (`project.contextWarningDescription`), menghilangkan pengulangan kalimat yang sama dua kali berturut-turut serta meniadakan `<dialog>` bersarang di dalam `EditProjectDialog`.

**C3. Penghapusan em dash literal (`R-02`) dan penyelarasan `PartialDateEditor` di S03 (`/imports/[id]/review`)**
- **Lokasi:** `src/features/project/project-form.tsx:72, 79`, `src/features/profile/foundation-editors.tsx:82, 91`, `src/features/import/import-review-candidate.tsx:55-130`, `src/i18n/messages.ts`.
- **Spesifikasi solusi:**
  1. Tambahkan kunci i18n singkat tanpa em dash untuk opsi kosong bulan/hari: `profile.selectMonth` (`"Select month"` / `"Pilih bulan"`) dan `profile.selectDay` (`"Select day"` / `"Pilih tanggal"`), lalu ganti `<option value="">\u2014</option>` di `project-form.tsx` dan `foundation-editors.tsx`. (Ramah pembaca layar dan patuh penuh `antislop` Hard Gate `R-02`).
  2. Perbarui `PartialDateEditor` di `src/features/import/import-review-candidate.tsx` agar memakai `.date-fields-grid`, `<Input>` numerik 4 digit untuk `year`, `<Select>` `monthOptions(locale)` untuk `month`, dan `<Select>` `DAY_OPTIONS` untuk `day`, serta menyembunyikan bagian yang tidak dipakai oleh `parts.precision` (`unknown` menyembunyikan tahun/bulan/hari; `year` menyembunyikan bulan/hari; `month` menyembunyikan hari) selaras dengan `project-form.tsx` dan `foundation-editors.tsx`. Pertahankan kontrak `normalizePartialDate`, `onChange`, `onInvalid`, `id`, dan `aria-label` yang ada.

---

### 3.4 Workstream D: Grid Responsif, Dashboard, Target Sentuh `>= 44px`, Hierarki S12, dan `error.tsx` (`R-03`, `R-27`, `C-4`)

**D1. Grid filter Achievements (`/achievements`)**
- **Lokasi:** `src/app/(workspace)/achievements/page.tsx:62`, `src/app/globals.css:587`.
- **Spesifikasi solusi:** Tambahkan kelas modifier `workspace-filter-form workspace-filter-form--single` pada form filter `/achievements` dengan `grid-template-columns: minmax(0, 22rem) auto; justify-content: start;` pada `> 420px` dan `minmax(0, 1fr)` pada `<= 420px`, sehingga satu dropdown `Project` dan tombol `Apply filters` tidak menyisakan dua kolom kosong atau meregangkan tombol menjadi setengah layar tablet.

**D2. Perbaikan selector hover, baris satu kolom, dan skeleton Dashboard (`/dashboard`)**
- **Lokasi:** `src/app/globals.css:2011-2026, 2098, 2206`, `src/features/dashboard/dashboard-view.tsx:118`, `src/app/(workspace)/dashboard/loading.tsx:19`.
- **Spesifikasi solusi:**
  1. Perbaiki typo `.dashboard-row:hover .dashboard-row span` di `globals.css:2022` menjadi `.dashboard-row:hover span`.
  2. Tambahkan aturan `.dashboard-row:not(:has(> time)) { grid-template-columns: minmax(0, 1fr); }` agar baris `Current projects` (yang hanya berisi `<span>{project.title}</span>`) memakai lebar penuh satu kolom, bukan terjepit di track tanggal `minmax(6.5rem, auto)`.
  3. Selaraskan `DashboardLoading` (`src/app/(workspace)/dashboard/loading.tsx`) menjadi tumpukan satu kolom yang mencerminkan struktur nyata `DashboardView` (3 kartu statistik + seksi daftar bertumpuk), dan hapus aturan 2 kolom `.dashboard-loading-columns` di `@media (min-width: 48rem)` agar transisi skeleton ke data bebas loncatan tata letak. *(Catatan: tree ARIA `DashboardView` saat data selesai dimuat tidak berubah sama sekali sehingga `T25-aria/s04-dashboard.aria.yml` tetap valid 100%).*

**D3. Peningkatan target sentuh mobile ke minimal `44 x 44 px` (`R-03`, `Design.md` §31.1)**
- **Lokasi & spesifikasi solusi:**
  1. **`SkillTags` (`src/features/achievement/skill-tags.tsx:40-44`, `globals.css`):** Pertahankan struktur DOM `<span>{name}<button type="button" aria-label={...}>×</button></span>` agar snapshot ARIA terkunci `T25-aria/s08-achievement-confirmed.aria.yml` tetap identik, tetapi tambahkan kelas `.skill-tag-chip` (tinggi minimal `44px`, padding kiri `var(--space-3)`, padding kanan `0`, `gap: var(--space-1)`) dan `.skill-tag-remove` (`min-width: var(--touch-target-min); min-height: var(--touch-target-min); display: inline-grid; place-items: center; border-radius: var(--radius-full)`).
  2. **Tombol ganti mode di S01 (`src/features/auth/sign-in-client.tsx:109, 116, 138, 153`, `globals.css`):** Tambahkan kelas `.auth-inline-button` (`display: inline-flex; min-height: var(--touch-target-min); align-items: center; padding-inline: var(--space-1);`) pada tombol `Forgot password?`, `Create account`, `Sign in`, dan `Back to sign in`.
  3. **Disclosure & radio/checkbox di S03 dan S13 (`src/app/globals.css:2608, 2641, 2888`):**
     - Pada `.cv-pool summary` dan `.import-excerpt summary`, set `min-height: var(--touch-target-min); align-content: center;` (menggunakan `align-content: center`, **bukan** `display: flex`, agar penanda segitiga disclosure bawaan `<summary>` tetap tampil di semua browser!).
     - Pada `.import-radio, .import-checkbox`, naikkan `min-height: 24px` menjadi `min-height: var(--touch-target-min)` dengan ukuran input `1.125rem` (`18px`) dan `accent-color: var(--color-action-primary)`.
  4. **Tautan teks di Landing (`src/app/globals.css:3375`, menutup flake P3 `T33` N1):** Tambahkan `padding-block: var(--space-2); box-sizing: border-box;` pada `.landing-text-link` (atau pastikan tinggi kotak terkomputasi `>= 46px`) sehingga `getBoundingClientRect().height` pada tautan `halo@myworkpulse.my.id` di `/` tidak pernah turun ke `43.99px` akibat pembulatan sub-piksel transformasi scroll reveal di 360 px.

**D4. Hierarki informasi S12 Profile (`src/features/profile/profile-workspace.tsx:57-104`)**
- **Spesifikasi solusi:** Susun ulang urutan vertikal S12 menjadi tiga blok yang logis:
  1. **Profil & Impor (`#profile-title`):** `Personal details` (`ProfileEditor`) + `Import from a CV`.
  2. **Rekam Karier (`#career-records-title`):** `FoundationEditors` (`Experience`, `Education`, `Certifications`, `Skills`).
  3. **Privasi & Akun (`#privacy-account-title` atau kartu penutup):** `AiConsentCard` diikuti paling bawah oleh `DeleteAccountCard`.
  Seluruh selector tombol, heading, dialog, dan fokus reautentikasi T23/T29 tetap tidak berubah.

**D5. Route Error Boundaries (`src/app/(workspace)/error.tsx` dan `src/app/error.tsx`)**
- **Spesifikasi solusi:**
  - Buat dua Client Component ringan `src/app/(workspace)/error.tsx` dan `src/app/error.tsx` (dengan helper UI bersama `src/components/ui/route-error-fallback.tsx` yang me-reuse `Card`, `InlineError`, dan `Button`).
  - Baca bahasa aktif dari `document.documentElement.lang === "id" ? "id" : "en"` tanpa ketergantungan request server (sehingga tetap aman saat server gagal).
  - Tampilkan judul dan pesan terlokalisasi (`error.unavailable`), sertakan `error.digest` sebagai `correlationId` hanya bila berbentuk token aman (`^[A-Za-z0-9_-]{1,64}$`), **jangan pernah** menampilkan `error.message` atau stack trace ke layar/DOM, serta sediakan tombol `Retry` (`onClick={() => reset()}`) dan tautan aman ke `/dashboard` (untuk workspace) atau `/` (untuk root).

---

## 4. Kontrak Verifikasi & `antislop` Delivery Gate

Sebelum `UI01` dinyatakan selesai, pelaksana dan gate reviewer wajib menjalankan:

1. **Suite otomatis pasca-`TS01`:**
   - `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm test:storybook`, `pnpm ops:verify-docs`, `pnpm build`
   - Build E2E tunggal `pnpm test:e2e:build` lalu `$env:WORKPULSE_E2E_SKIP_BUILD = "1"` diikuti `pnpm test:e2e` (`smoke`), `pnpm test:e2e:core`, `pnpm test:e2e:assisted`, `pnpm test:e2e:cv`, `pnpm test:e2e:account`, `pnpm test:e2e:release`, dan `pnpm test:e2e:auth-google`
   - `pnpm ops:check` (wajib exit `0`, seluruh 8 metrik `0`, dan `git status --short` bersih)
2. **Pemeriksaan khusus `UI01`:**
   - Verifikasi otomatis di Playwright bahwa pada `/cv` saat digulir ke bawah pada `1440x900` dan `360x800` (termasuk setelah scroll naik sedikit ketika mobile header muncul), `boundingBox().top` dari `.cv-save-bar` selalu `>= boundingBox().bottom` dari `.workspace-topbar` / `.workspace-mobile-header` yang terlihat.
   - Verifikasi `getBoundingClientRect().height >= 44` pada tombol hapus skill (`SkillTags`), tombol mode `/sign-in`, `.cv-pool summary`, `.import-excerpt summary`, `.import-radio`, `.import-checkbox`, dan `.landing-text-link`.
   - Verifikasi 0 karakter em dash (`\u2014`) baru di seluruh file `src/` dan `docs/` yang disentuh `UI01`, serta 5 file `docs/verification/T25-aria/*.aria.yml` tetap lulus tanpa modifikasi.
   - Pencatatan laporan **PASS/FAIL `antislop` Delivery Gate** lengkap (Block 1 sampai Block 4 + suplemen UI, Copywriting, Human, Layoutmobile + bukti klik/interaksi elemen demi elemen pada tema light & dark, 360 px & 1440 px sesuai `R-35`).
