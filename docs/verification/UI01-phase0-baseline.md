# UI01 Fase 0: Baseline dan Pre-flight Check

- Tanggal: 18 Desember 2026
- Branch: `t3/ui-audit-remediation` (di-reset ke base `t3/ts01-test-suite-slimming` @ `b68f471d43af6af877df09de4d566468e86691f0`)
- Pelaksana: Satu agent implementasi (tanpa subagent, tanpa perubahan backend/DB/worker)
- Spec & Plan:
  - `docs/superpowers/specs/2026-12-18-ui-audit-remediation-design.md`
  - `docs/verification/UI01-implementation-plan.md`

## 1. Design Read & Dials (`antislop` R-37)

- App workspace (`S01` sampai `S14`): Reading this as workspace karier privat berbasis web dan mobile web untuk pekerja profesional individu, dengan bahasa visual muted-sage editorial yang tenang dari `Design.md`, dial **ENERGY 1 / RHYTHM 1 / MOTION 2**.
- Public landing (`/`): Reading this as halaman pendaratan publik untuk calon peserta pilot, dengan bahasa permukaan hangat dan contoh UI asli dari `Design.md` bagian 16.4, dial **ENERGY 2 / RHYTHM 2 / MOTION 3**.
- Skill `antislop` dibaca langsung dari worktree: `.codex/skills/antislop/SKILL.md`, `.codex/skills/antislop-ui/SKILL.md`, `.codex/skills/antislop-copywriting/SKILL.md`, `.codex/skills/antislop-human/SKILL.md`, `.codex/skills/antislop-layoutmobile/SKILL.md`, dan `.codex/skills/antislop-code/SKILL.md`.

## 2. Lingkungan & Instalasi

- `pnpm install --frozen-lockfile`: exit 0 (599 paket, lockfile up to date).
- `.env.local` disalin ke root worktree (git-ignored, tidak pernah dicetak atau di-commit).
- Docker/Supabase belum dinyalakan pada Fase 0 (tidak dibutuhkan hingga Fase 4 E2E & `ops:check`).

## 3. Hasil Baseline Gate Cepat

| Perintah | Exit | Hasil |
| --- | ---: | --- |
| `pnpm lint` | 0 | Clean (`eslint . --max-warnings 0`) |
| `pnpm typecheck` | 0 | Clean (`tsc --noEmit`) |
| `pnpm test` | 0 | 38 files, 1257 tests passed (7.44s) |
| `pnpm ops:verify-docs` | 0 | `ok (37 env vars, 8 metrics, 14 blockers)` |

## 4. Verifikasi Kode Baseline terhadap Rencana UI01

Semua target pada Matriks Kepemilikan File terkonfirmasi hadir pada base `b68f471`:
- `src/app/globals.css`: `.workspace-topbar` (`z-index: 20`, `min-height: 72px`), `.cv-save-bar` (`top: 0; z-index: 5`), `.cv-preview-column` (`top: var(--space-4)`), `.workspace-quick-log-form` (dead CSS), `.ui-message` (tanpa fallback warna netral), `.project-form-grid` & `.project-date-grid` (digabung 1fr), `.ui-dialog.project-edit-dialog` (`880px`), `.dashboard-row:hover .dashboard-row span` (typo selector), `.dashboard-loading-columns` (2 kolom di `>= 48rem`), `.import-radio, .import-checkbox` (`min-height: 24px`), `.cv-pool summary` dan `.import-excerpt summary` (tanpa `min-height: var(--touch-target-min)`), `.landing-text-link` (tanpa `padding-block`).
- `src/features/achievement/metrics-editor.tsx`: memakai `border-[var(--color-border)]`.
- `src/app/update-password/page.tsx`: merender `t(locale, "auth.invalidRecovery")` di bawah `<UpdatePasswordForm>`.
- `src/features/project/project-form.tsx`: memakai nested `<Dialog open={contextDialogOpen}>` dan opsi `<option value="">\u2014</option>`.
- `src/features/profile/foundation-editors.tsx`: memakai opsi `<option value="">\u2014</option>`.
- `src/features/import/import-review-candidate.tsx`: `PartialDateEditor` masih memakai `<Input>` numeric untuk bulan dan hari serta menampilkan ketiga bagian meski `precision` lebih rendah.
- `src/features/profile/profile-workspace.tsx`: `AiConsentCard` dan `DeleteAccountCard` berada di atas `Career Records`.

## 5. Langkah Berikutnya

Masuk ke **Fase 1** (Workstream A & B) dengan mode `antislop` aktif (`during`, session override).
