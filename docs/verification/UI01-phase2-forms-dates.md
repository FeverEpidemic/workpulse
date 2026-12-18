# UI01 Fase 2: Recovery Copy, Project Form Ergonomics, Konfirmasi Konteks Inline & Partial Dates

- Tanggal: 18 Desember 2026
- Branch: `t3/ui-audit-remediation`
- Mode `antislop`: `during` (session override)

## 1. Tujuan Fase

Menyelesaikan Workstream C (`UI01-implementation-plan.md`):
- **C1:** Menghapus paragraf palsu `{t(locale, "auth.invalidRecovery")}` di `src/app/update-password/page.tsx` pada jalur sesi recovery yang valid (S01).
- **C2:** Memisahkan `.project-form-grid` (2 kolom pada `@media (min-width: 640px)`, menghapus override 880 px yang memaksa 1 kolom) dari `.project-date-grid` (selalu 1 kolom dengan date parts 3 kolom), memperlebar `.ui-dialog.project-edit-dialog` ke `min(100% - 32px, 720px)`, serta menghapus rule mati `.import-date-grid`.
- **C3:** Mengganti `<Dialog>` bersarang di `src/features/project/project-form.tsx` dengan panel konfirmasi konteks inline (`<section role="region" aria-labelledby="...">`) yang dipindahkan fokusnya saat dipicu, mengisolasi `Escape` via `event.preventDefault()` dan `event.stopPropagation()` tanpa menutup `EditProjectDialog`, menutup otomatis saat `experience_id` dikembalikan ke nilai awal, dan menampilkan `project.contextWarning` tepat satu kali tanpa pengulangan judul dialog.
- **C4:** Menghapus literal em dash dari `<option value="">` pada field bulan dan tanggal di `project-form.tsx` dan `foundation-editors.tsx` lewat key i18n baru `profile.selectMonth` dan `profile.selectDay` (`en`/`id`), serta menyelaraskan `PartialDateEditor` di `src/features/import/import-review-candidate.tsx` menggunakan `.date-fields-grid`, `monthOptions(locale)`, `DAY_OPTIONS`, visibilitas input sesuai precision, dan sinkronisasi saat reset draft.

## 2. File Berubah

- `src/app/globals.css`
- `src/app/update-password/page.tsx`
- `src/features/import/import-review-candidate.tsx`
- `src/features/profile/foundation-editors.tsx`
- `src/features/project/project-form.tsx`
- `src/i18n/messages.ts`
- `tests/unit/auth-ui.test.tsx`
- `tests/unit/cv-builder-ui.test.tsx`
- `tests/unit/i18n.test.ts`
- `tests/unit/import-ui.test.tsx`
- `tests/unit/project-domain.test.ts`
- `docs/verification/UI01-phase2-forms-dates.md`

## 3. Hasil Verifikasi

| Perintah | Exit | Hasil |
| --- | ---: | --- |
| `pnpm lint` | 0 | Clean (`eslint . --max-warnings 0`) |
| `pnpm typecheck` | 0 | Clean (`tsc --noEmit`) |
| `pnpm test` | 0 | 38 files, 1269 tests passed (6.34s) |
| `pnpm test:storybook` | 0 | 9 files, 42 tests passed (9.68s) |

Pemeriksaan R-02 (scan `0x2014` dan spaced double-hyphen) pada diff Fase 2 = `0` temuan, dan diff jalur terlarang terhadap `b68f471` (`supabase/`, `workers/`, `src/server/`, `package.json`, `pnpm-lock.yaml`, `docs/verification/T25-aria/`) = `0` baris.

## 4. Langkah Berikutnya

Lanjut ke **Fase 3** (Workstream D): filter tunggal `/achievements`, layout 1 kolom & hover row `/dashboard`, touch target minimum `44px` (`SkillTags`, `/sign-in`, `<summary>` disclosure, radio/checkbox S03, landing text link), hierarki S12 Profile, serta error boundary `RouteErrorFallback` yang aman dan terlokalisasi (`src/app/(workspace)/error.tsx`, `src/app/error.tsx`).
