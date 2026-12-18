# UI01 Fase 1: Token, Notice Semantik, `aria-disabled`, Sticky Layering & Anchor Scroll

- Tanggal: 18 Desember 2026
- Branch: `t3/ui-audit-remediation`
- Mode `antislop`: `during` (session override)

## 1. Tujuan Fase

Menyelesaikan Workstream A dan B:
- **A1:** Menyelaraskan offset sticky `.cv-save-bar` dan `.cv-preview-column` melalui `--workspace-sticky-offset` (`72px` desktop, `52px`/`0px` mobile via `:has()`) dan menambah `--shadow-sm` pada `.cv-save-bar`.
- **A2:** Menambahkan `scroll-margin-top: calc(var(--workspace-sticky-offset, 72px) + 5.5rem)` pada target anchor `/cv` serta menyelaraskan `.profile-record-anchor` menjadi `calc(var(--workspace-sticky-offset, 72px) + var(--space-6))`.
- **B1:** Mengganti `border-[var(--color-border)]` di `MetricsEditor` dengan `border-[var(--color-border-default)] bg-[var(--color-bg-subtle)]`.
- **B2:** Mendefinisikan `.project-achievement-row` pada desktop (`minmax(0, 1fr) auto`) dan mobile `<= 880px` (`minmax(0, 1fr)`).
- **B3:** Melengkapi gaya dasar netral `.ui-message` (`14.87:1` light, `14.09:1` dark), memasang `ui-message--info` / `ui-message--warning` pada `cv-builder.tsx`, `cv-export-page.tsx`, dan `sign-in-client.tsx` (menghapus class amber hardcoded), menghapus `.workspace-quick-log-form`, dan menyederhanakan `StateIcon`.
- **B4:** Memindahkan aturan `[aria-disabled="true"]` (`cursor: not-allowed; opacity: 0.75;`) ke level primitif tombol (`.button-primary`, `.button-secondary`, `.button-danger`, `.ui-button-ghost`, `.ui-icon-button`) serta mengunci `:hover` dan `:active` ke `:not(:disabled):not([aria-disabled="true"])`. Kontras `.button-secondary[aria-disabled="true"]` di atas `--color-bg-surface`: `7.25:1` light, `9.28:1` dark (`contrast-check.py`).

## 2. File Berubah

- `src/app/globals.css`
- `src/features/achievement/metrics-editor.tsx`
- `src/features/cv/cv-builder.tsx`
- `src/features/cv/cv-export-page.tsx`
- `src/features/auth/sign-in-client.tsx`
- `tests/unit/auth-ui.test.tsx`
- `tests/unit/achievement-domain-ui.test.tsx`
- `tests/unit/cv-builder-ui.test.tsx`
- `tests/unit/cv-export-ui.test.tsx`

## 3. Hasil Verifikasi

| Perintah | Exit | Hasil |
| --- | ---: | --- |
| `pnpm lint` | 0 | Clean (`eslint . --max-warnings 0`) |
| `pnpm typecheck` | 0 | Clean (`tsc --noEmit`) |
| `pnpm test` | 0 | 38 files, 1262 tests passed (7.90s) |
| `pnpm test:storybook` | 0 | 9 files, 42 tests passed (15.52s) |

## 4. Langkah Berikutnya

Lanjut ke **Fase 2** (Workstream C): hapus pesan palsu `auth.invalidRecovery` di `/update-password`, perbaiki ergonomi `ProjectForm` & `EditProjectDialog` (grid 2 kolom + konfirmasi konteks inline non-nested), serta hapus em dash dan selaraskan `PartialDateEditor` di S03.
