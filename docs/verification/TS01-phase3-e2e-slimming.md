# TS01 — Fase 3 Receipt: Penyederhanaan & Percepatan Suite E2E

- Tanggal: 2026-12-18
- Branch: `t3/ts01-test-suite-slimming`
- Tujuan: Menyatukan fixture dan drain worker E2E ke `tests/e2e/helpers/fixture.ts` dan `tests/e2e/helpers/workers.ts`, mengaktifkan caching sesi `storageStateFor` pada skenario non-auth, meng-gate screenshot verifikasi lewat `WORKPULSE_WRITE_SHOTS=1`, menghilangkan tunggu real-clock T30 menggunakan `page.clock` serta loop duplikat T30 antara `release-a11y.spec.ts` dan `motion-loading.spec.ts`, dan mengonsolidasikan spec `evidence*` → `evidence.spec.ts` serta `m2+m3+m4` → `manual-journey.spec.ts`.

## 1. Perubahan File & Optimasi

- **Helper bersama:**
  - Dibuat `tests/e2e/helpers/fixture.ts`: `createUser`, `seedCareer`, `seedCv`, `requestExport`, `consent`, `signIn`, `storageStateFor`, `contextWithUser`, `confirmFromMail` (klik lewat opaque origin `data:text/html`), `expectNoOverflow`, `writeVerificationShot` (no-op default kecuali `WORKPULSE_WRITE_SHOTS=1`), `removeUsers`.
  - Dibuat `tests/e2e/helpers/workers.ts`: drain worker in-process (`drainEvidenceWorker`, `drainAiWorker`, `drainImportWorker`, `drainExportWorker`, `drainUntilCompleted` mencakup pass `account-deletion` + cleanup `evidence`/`import`/`export`) serta `runWorkerCliOnce` untuk `m5-pilot-journey.spec.ts`.
- **Konsolidasi spec & konfigurasi:**
  - `evidence-api.spec.ts` + `evidence-ui.spec.ts` → `tests/e2e/evidence.spec.ts`.
  - `m2-manual-journey.spec.ts` + `m3-assisted-journey.spec.ts` + `m4-cv-journey.spec.ts` → `tests/e2e/manual-journey.spec.ts` (mempertahankan guard tanpa AI dan skenario beda timezone `Pacific/Pago_Pago` vs `Pacific/Kiritimati`).
  - Dihapus 10 file lama: `helpers/{account-deletion,ai,export,import}-worker.ts`, `helpers/release-fixture.ts`, `evidence-{api,ui}.spec.ts`, `m{2,3,4}-*.spec.ts`.
  - `playwright.config.ts` diperbarui agar `core` menunjuk `evidence.spec.ts` dan `account` menunjuk `manual-journey.spec.ts`.
- **Percepatan `release` & penghapusan race:**
  - `motion-loading.spec.ts` & `helpers/motion-loading.ts`: memakai `page.clock` (`fastForward`) untuk lifecycle toast (4,4s + 200ms) dan pending/loading state tanpa sleep `35s`; loop Axe T30 disimpan satu kali di `motion-loading.spec.ts` setelah deduplikasi 8 uji duplikat di `release-a11y.spec.ts`.
  - `landing-motion.spec.ts`: memperbaiki race hidrasi SSR pada hero story dengan polling `window.__storyLog.at(-1)?.[1] === "done"` dan `data-phase="done"`.
  - `release-a11y.spec.ts` & `landing.spec.ts`: memindahkan `waitForLoadState("networkidle")` hanya setelah `screen.prepare` (bukan 2× pada semua 80 navigasi matrix) dan memakai ulang context guest per `(width, theme, locale)`.
  - `ai-review.spec.ts` & `cv-export.spec.ts`: menunggu state queued persisten di DB (`.ai-analysis-progress` / `cv-export-status` `"Waiting to start"`) sebelum memanggil in-process worker drain (menghindari race label pending `SubmitButton`).

## 2. Perbandingan Kuantitatif vs Baseline

| Metrik | Fase 0 (Baseline) | Fase 3 | Selisih vs Fase 0 |
| --- | ---: | ---: | ---: |
| Total file `tests/e2e/**` | 36 | **30** (25 spec + 5 helper) | **-6 (-16,7%)** |
| Baris non-kosong `tests/e2e/**` | 11.403 | **10.433** | **-970 (-8,5%)** |
| Baris total `tests/e2e/**` | 12.556 | **11.535** | **-1.021 (-8,1%)** |
| Durasi `pnpm test:e2e:release` (`WORKPULSE_E2E_SKIP_BUILD=1`) | 786,59 s | **326,85 s** (79 passed, 1 skipped `T32_RECORD_VIDEO`) | **-459,74 s (-58,4%)** |

## 3. Hasil Verifikasi Aktual

| Perintah | Exit | Hasil | Durasi (s) | Catatan |
| --- | ---: | --- | ---: | --- |
| `pnpm typecheck` | 0 | Clean (`tsc --noEmit`) | — | Setelah cleanup 10 file |
| `pnpm lint` | 0 | Clean (`--max-warnings 0`) | — | Setelah cleanup 10 file |
| `pnpm test:e2e:build` | 0 | Clean (`next build`) | 29,03 | Sekali sebelum suite E2E |
| `pnpm test:e2e` (`smoke`) | 0 | 2 passed | 4,52 | `WORKPULSE_E2E_SKIP_BUILD=1` |
| `pnpm test:e2e:core` | 0 | 11 passed | 155,79 | Termasuk `evidence.spec.ts` |
| `pnpm test:e2e:assisted` | 0 | 41 passed | 220,47 | `ai-consent`, `ai-review`, `import-onboarding`, `import-review` |
| `pnpm test:e2e:cv` | 0 | 38 passed | 215,00 | Real Gotenberg PDF & pdf.js |
| `pnpm test:e2e:account` | 0 | 9 passed | 111,28 | `account-deletion`, `m5-pilot-journey` (`runWorkerCliOnce`), `manual-journey`; selesai setelah perbaikan `drainUntilCompleted` di `workers.ts` |
| `pnpm test:e2e:release` | 0 | 79 passed, 1 skipped | 326,85 | `WORKPULSE_E2E_SKIP_BUILD=1` (-58,4% vs 786,59s) |
| `pnpm test:e2e:auth-google` | 0 | 17 passed | 40,68 | Port terisolasi 3101; selesai setelah perbaikan `workers.ts` |
| `pnpm ops:check` | 0 | All 8 metrics = 0 | — | Setelah rangkaian E2E |

- `git status --short docs/verification`: **0** file screenshot termodifikasi atau untracked.
- Hardcode `127.0.0.1:30xx` di `tests/e2e/**`: **0**.
- Catatan sisa pre-TS01: `auth.users` pada container DB lokal memiliki 47 akun `@workpulse.test` historis bertanggal `2026-09-26` s.d. `2026-11-06` (bukan dari eksekusi hari ini; akan dibersihkan dan diverifikasi = `0` sebelum penutupan Fase 5). Re-verifikasi penuh seluruh 7 suite E2E secara seragam pasca-perbaikan terakhir juga dilakukan pada Fase 5.

## 4. Langkah Berikutnya

Lanjut ke **Fase 4**: membuat `tests/integration/support/harness.ts` (`UNION ALL` SQL untuk `rowsLeft` dan `sentinelHits`, reuse akun `beforeAll` untuk skenario non-destruktif, teardown bersih) dan mengonsolidasikan `tests/integration/` menjadi ≤ 25 file sambil mempertahankan seluruh uji race `Promise.all`/`Promise.allSettled`, sentinel redaction, `release-ownership.test.ts`, dan `release-restore.test.ts`.
