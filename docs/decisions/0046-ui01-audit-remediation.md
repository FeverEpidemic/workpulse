# Decision 0046: UI01 remediasi audit UI/UX, token desain, ergonomi form, dan route error boundaries

Date: 18 Desember 2026

Status: Accepted. Task UI01 DONE lokal pada 18 Desember 2026 (closeout reviewer). Tindak lanjut audit mendalam UI/UX terhadap `Design.md`, `AGENTS.md`, dan disiplin `antislop` (mode `during`, session override). Dieksekusi oleh `gemini-4-hydrogen-xhigh` (Fase 0 sampai Fase 4) pada branch `t3/ui-audit-remediation` di atas `TS01` (`b68f471`). Gate review oleh `gemini-4-carbon`: **PASS** tanpa P0 sampai P2, satu perapian higienitas unit test P3 (`RV1`) ditutup pada closeout Fase 5. [Spec](../superpowers/specs/2026-12-18-ui-audit-remediation-design.md), [rencana](../verification/UI01-implementation-plan.md), [gate review](../verification/UI01-gate-review.md), [bukti](../verification/UI01-audit-remediation.md). Nol perubahan pada `supabase/`, `workers/`, `src/server/`, `package.json`, `pnpm-lock.yaml`, maupun kelima snapshot `docs/verification/T25-aria/*.aria.yml`.

## Context

Audit menyeluruh terhadap seluruh route publik dan workspace (`/` serta `S01` sampai `S14`) menemukan 14 celah ketelitian UI/UX dan sistem desain tanpa defek backend/database:

1. **Tabrakan elemen sticky dan tertutupnya deep-link anchor:** `.workspace-topbar` (`min-height: 72px`, `z-index: 20`) dan `.workspace-mobile-header` (`52px`, `z-index: 20`) bertumpuk di atas `.cv-save-bar` (`top: 0; z-index: 5`) serta `.cv-preview-column` (`top: var(--space-4)`), sementara target deep-link `/cv` (`#cv-pool-achievements`, `#cv-profile`, `[id^="cv-item-"]`) belum memiliki `scroll-margin-top`.
2. **Token, notice semantik, dan `aria-disabled` belum seragam:** `MetricsEditor` merujuk variabel tak terdefinisi `--color-border`; `.project-achievement-row` belum didefinisikan di stylesheet; `.ui-message` tanpa modifier tidak memiliki warna latar/border dasar; `/sign-in` meng-hardcode warna Tailwind amber; dan `[aria-disabled="true"]` belum mencegah efek `:hover` maupun `:active` `scale(0.97)` di level primitif tombol.
3. **Copy keliru di `/update-password`, dialog bersarang di `ProjectForm`, dan inkonsistensi tanggal parsial:** `/update-password` merender `auth.invalidRecovery` pada sesi pemulihan yang valid; `.project-form-grid` terjepit menjadi 1 kolom di desktop akibat berbagi rule dengan `.project-date-grid`; perubahan `Experience` pada proyek beraktivitas membuka `<Dialog>` kedua di atas `EditProjectDialog` dengan teks peringatan ganda; opsi `<select>` bulan/hari memakai karakter literal em dash; dan `PartialDateEditor` di S03 memakai `<Input>` angka mentah alih-alih dropdown `monthOptions`/`DAY_OPTIONS`.
4. **Grid filter tunggal, ketidaksejajaran Dashboard, target sentuh `< 44px`, urutan S12, dan ketiadaan `error.tsx`:** Filter tunggal `/achievements` terentang di grid 4 kolom; selector `.dashboard-row:hover .dashboard-row span` salah tulis dan `DashboardLoading` merender 2 kolom (berbeda dari `DashboardView` 1 kolom); beberapa kontrol sekunder (`SkillTags` remove, tombol mode `/sign-in`, `<summary>` pool CV & kutipan impor, radio/checkbox S03, `.landing-text-link`) berukuran di bawah `44px`; kartu destruktif `DeleteAccountCard` di S12 muncul di atas `Career Records`; serta belum ada route error boundary `error.tsx`.

Dua keputusan produk terdahulu dipertahankan utuh dan sengaja tidak diubah: tombol `More` pada header mobile yang khusus muncul di `/settings/profile` (Decision 0035 #5, `Design.md` bagian 4.3) dan posisi sticky `.import-review-aside` di S03 yang berada di luar layout `(workspace)`.

## Decisions

1. **Koordinasi lapisan sticky tunggal lewat `--workspace-sticky-offset` dan `scroll-margin-top` terukur.**
   - `.workspace-layout` mendefinisikan `--workspace-sticky-offset: 72px` pada desktop (`> 880px`), `52px` pada mobile (`<= 880px`), dan `0px` saat header mobile tersembunyi melalui `.workspace-layout:has(.workspace-mobile-header[data-hidden="true"]:not(:focus-within))`.
   - `.cv-save-bar` menggunakan `top: calc(var(--workspace-sticky-offset, 0px) + var(--space-2))`, `z-index: 15`, dan `--shadow-sm` (transisi dimatikan pada `prefers-reduced-motion: reduce`); `.cv-preview-column` menyesuaikan `top` dan `max-height`; seluruh target anchor `/cv` dan `.profile-record-anchor` diberi `scroll-margin-top` berbasis `--workspace-sticky-offset`.
2. **Standarisasi token permukaan, `.ui-message`, dan kejujuran interaksi `[aria-disabled="true"]`.**
   - `MetricsEditor` memakai `--color-border-default` dan `--color-bg-subtle`; `.project-achievement-row` diatur `minmax(0, 1fr) auto` di desktop dan `1fr` di mobile; rule mati `.workspace-quick-log-form`, `.import-date-grid`, `.dashboard-loading-columns`, serta cabang mati `StateIcon` dihapus.
   - `.ui-message` memperoleh dasar netral kontras tinggi (`14.87:1` light, `14.09:1` dark), sedangkan notice di `cv-builder.tsx`, `cv-export-page.tsx`, dan `sign-in-client.tsx` menggunakan modifier semantik `--info` dan `--warning`.
   - Primitif tombol menerapkan `cursor: not-allowed; opacity: 0.75;` pada `[aria-disabled="true"]` (kontras efektif terblending `7.25:1` light dan `9.28:1` dark pada `.button-secondary` di atas `--color-bg-surface`) serta menahan `:hover` dan `:active` `scale(0.97)` menggunakan `:not(:disabled):not([aria-disabled="true"])`.
3. **Ergonomi `ProjectForm`, konfirmasi konteks inline non-nested, dan penyatuan tanggal parsial bebas em dash (`R-02`).**
   - Pesan `auth.invalidRecovery` dihapus dari halaman `/update-password` untuk sesi recovery yang valid (sesi tidak valid tetap dialihkan ke `/sign-in?notice=invalidRecovery`).
   - `.project-form-grid` dikembalikan menjadi 2 kolom pada `>= 640px` (`.project-date-grid` tetap 1 kolom) dengan lebar `.project-edit-dialog` `min(100% - 32px, 720px)`.
   - Nested `<Dialog>` konfirmasi perubahan `Experience` di `ProjectForm` diganti dengan `<section role="region">` inline berfokus yang mengisolasi tombol `Escape` (`preventDefault` + `stopPropagation`) tanpa menutup `EditProjectDialog`.
   - Key kamus `profile.selectMonth` dan `profile.selectDay` (`en`/`id`) menggantikan seluruh `<option>` em dash di `project-form.tsx` dan `foundation-editors.tsx`, serta menyatukan `PartialDateEditor` di S03 dengan `monthOptions(locale)` dan `DAY_OPTIONS` yang menyembunyikan field di luar `precision`.
4. **Perapian filter/Dashboard, target sentuh `>= 44px` ramah snapshot ARIA, hierarki S12, dan `RouteErrorFallback` aman.**
   - `/achievements` memakai `.workspace-filter-form--single` (`minmax(0, 22rem) auto`, stacked di mobile); `.dashboard-row:hover span`, `.dashboard-row:not(:has(> time))`, dan skeleton 1 kolom `DashboardLoading` diselaraskan.
   - `SkillTags` (`.skill-tag-chip` + `.skill-tag-remove`), `.auth-inline-button`, `.cv-pool summary` dan `.import-excerpt summary` (tetap `display: list-item` + `align-content: center`), `.import-radio`/`.import-checkbox`, serta `.landing-text-link` memenuhi tinggi sentuh `>= 44px` tanpa mengubah satu baris pun dari 5 snapshot `T25-aria/*.aria.yml`.
   - Di S12 (`/settings/profile`), `Career Records` ditempatkan di atas `AiConsentCard` dan `DeleteAccountCard`.
   - `src/components/ui/route-error-fallback.tsx`, `src/app/(workspace)/error.tsx`, dan `src/app/error.tsx` menyediakan pemulihan `reset()` terlokalisasi yang menyembunyikan `error.message`/`error.stack` dan hanya meneruskan `error.digest` alfanumerik tervalidasi (`/^[A-Za-z0-9_-]{1,64}$/`).

## Consequences

- Bar aksi simpan dan preview CV tidak pernah lagi tertutup topbar desktop maupun mobile header saat pengguna menggulir naik atau turun, dan lompatan anchor dari Dashboard maupun tombol review langsung terlihat utuh.
- Seluruh 199 pengujian Playwright E2E lintas 7 project (`smoke`, `core`, `assisted`, `cv`, `account`, `release`, `auth-google`), `1.280` unit test (`39` file), `42` Storybook test (`9` file), `pnpm ops:verify-docs`, dan `pnpm ops:check` (`0` pada 8/8 metrik) lulus bersih dengan `0` perubahan pada `T25-aria/*.aria.yml` dan `0` item FAIL pada `antislop` Delivery Gate.
- Seluruh aturan CSS dan kalkulasi kontras efektif terblending `[aria-disabled="true"]` terpusat di `tests/unit/theme.test.ts`, menjaga kontrak 4-lapisan `TS01` (Decision 0045 #4).

## Not promised

- Pengujian Safari/iOS fisik pada perangkat nyata untuk safe area dan keyboard virtual tetap mengikuti catatan terbuka dari T27, T30, dan T31.
- Isian badan hukum final pada `/privacy` dan `/terms` (`LEGAL_DRAFT`) tetap menunggu kelengkapan pemilik produk sesuai T32.
