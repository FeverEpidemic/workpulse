# UI01 Fase 3: Filter Grid, Dashboard, Target Sentuh 44px, Hierarki S12 & Error Boundaries

- Tanggal: 18 Desember 2026
- Branch: `t3/ui-audit-remediation`
- Mode `antislop`: `during` (session override)

## 1. Tujuan Fase

Menyelesaikan Workstream D (`UI01-implementation-plan.md`):
- **D1:** Menambahkan class modifier `.workspace-filter-form.workspace-filter-form--single` (`minmax(0, 22rem) auto`) di `src/app/(workspace)/achievements/page.tsx` dan `src/app/globals.css` (plus stacked `1fr` pada `@media (max-width: 420px)`).
- **D2:** Memperbaiki selector hover `.dashboard-row:hover span`, membuat row project tanpa `<time>` memakai grid 1 kolom (`.dashboard-row:not(:has(> time))`), menghapus wrapper/rule `.dashboard-loading-columns`, dan menyelaraskan `src/app/(workspace)/dashboard/loading.tsx` menjadi section `.dashboard-section` satu kolom.
- **D3:** Memperluas target sentuh minimum `44px` (`var(--touch-target-min)`) pada `SkillTags` (`src/features/achievement/skill-tags.tsx` sambil mempertahankan struktur DOM/ARIA `<span>{name}<button ...>×</button></span>` untuk `T25-aria/s08-achievement-confirmed.aria.yml`), tombol inline mode di `src/features/auth/sign-in-client.tsx` (`.auth-inline-button`), `<summary>` `.cv-pool` dan `.import-excerpt` (`align-content: center` tanpa `display: flex` agar triangle native Chromium tetap tampil), `.import-radio`/`.import-checkbox` S03, serta `.landing-text-link` (`calc(var(--touch-target-min) + 2px)` + `padding-block`).
- **D4:** Menyusun ulang `src/features/profile/profile-workspace.tsx` sehingga bagian `Career Records` (`#career-records-title`) berada di atas `AiConsentCard` dan `DeleteAccountCard`.
- **D5:** Menambahkan `src/components/ui/route-error-fallback.tsx` (`RouteErrorFallback` + `RouteErrorView`), `src/app/(workspace)/error.tsx`, dan `src/app/error.tsx` dengan validasi strict `digest` (`/^[A-Za-z0-9_-]{1,64}$/`), tanpa merender atau mencatat `error.message` maupun `error.stack`.

## 2. File Berubah

- `src/app/globals.css`
- `src/app/(workspace)/achievements/page.tsx`
- `src/app/(workspace)/dashboard/loading.tsx`
- `src/app/(workspace)/error.tsx`
- `src/app/error.tsx`
- `src/components/ui/route-error-fallback.tsx`
- `src/features/achievement/skill-tags.tsx`
- `src/features/auth/sign-in-client.tsx`
- `src/features/profile/profile-workspace.tsx`
- `tests/unit/achievement-domain-ui.test.tsx`
- `tests/unit/auth-ui.test.tsx`
- `tests/unit/error-boundary.test.tsx`
- `tests/unit/import-ui.test.tsx`
- `tests/unit/ui-motion-loading.test.tsx`
- `docs/verification/UI01-phase3-layout-touch-resilience.md`

## 3. Hasil Verifikasi

| Perintah | Exit | Hasil |
| --- | ---: | --- |
| `pnpm lint` | 0 | Clean (`eslint . --max-warnings 0`) |
| `pnpm typecheck` | 0 | Clean (`tsc --noEmit`) |
| `pnpm test` | 0 | 39 files, 1281 tests passed (6.51s) |
| `pnpm test:storybook` | 0 | 9 files, 42 tests passed (10.55s, cold cache) |
| `pnpm build` | 0 | Next.js 16.3.5 Turbopack production build clean |

Pemeriksaan R-02 (scan `0x2014` dan spaced double-hyphen) pada diff dan file baru Fase 3 = `0` temuan, dan diff jalur terlarang terhadap `b68f471` = `0` baris.

## 4. Langkah Berikutnya

Lanjut ke **Fase 4**: tambah assertion regresi browser di Playwright E2E (`cv-builder.spec.ts`, `projects-ui.spec.ts`, dan pengecekan touch target 44px), jalankan build-once sweep di seluruh 7 script E2E + `pnpm ops:check`, lakukan inspeksi interaktif per elemen (`R-35`), dan tulis laporan Delivery Gate di `docs/verification/UI01-phase4-e2e-delivery-gate.md`.
