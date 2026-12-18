# TS01 — Gate Review: Perampingan & Percepatan Arsitektur Test Suite

- Tanggal: 18 Desember 2026
- Branch yang direview: `t3/ts01-test-suite-slimming` (`5967549d28fb316e2b49da0a26d696f183d0b20c`)
- Base (`origin/main`): `5228c19f351b13c6e77d2c661cbff55e0e777e2c`
- Pelaksana Fase 0–5: `gemini-4-hydrogen-xhigh` (`antigravity_river/gemini-4-hydrogen`, Reasoning Extra)
- Reviewer Gate & Closeout Fase 6: `gemini-4-carbon`
- Rencana acuan: [TS01-implementation-plan.md](TS01-implementation-plan.md) §9 & §10; Spec: [2026-12-18-test-suite-slimming-design.md](../superpowers/specs/2026-12-18-test-suite-slimming-design.md)
- **Verdict:** **PASS** (`0` P0, `0` P1, `0` P2, `5` P3 — 3 catatan sinkronisasi dokumentasi `RV1`–`RV3` langsung dirapikan pada closeout Fase 6)

---

## 1. Pemeriksaan Checklist Gate Review (§9 Plan)

1. **Receipt `TS01-phase0` sampai `TS01-phase5` lengkap dengan angka & durasi nyata:** **PASS.** Seluruh enam receipt ([Fase 0](TS01-phase0-baseline.md), [Fase 1](TS01-phase1-runners-ci.md), [Fase 2](TS01-phase2-unit-consolidation.md), [Fase 3](TS01-phase3-e2e-slimming.md), [Fase 4](TS01-phase4-integration-slimming.md), [Fase 5](TS01-phase5-full-regression.md)) mencantumkan jumlah file, baris non-kosong/total, jumlah kasus test, dan waktu eksekusi aktual.
2. **Nol perubahan kode produk, pgTAP, PDF, perf, dan live smoke:** **PASS.** `git diff 5228c19..5967549 -- src/ workers/ supabase/ tests/pdf/ tests/perf/ tests/live/` menghasilkan tepat **0 baris**.
3. **Paritas `AGENTS.md` dan `docs/AGENTS.md`:** **PASS.** `git diff --no-index AGENTS.md docs/AGENTS.md` exit `0` baik pada `5967549` maupun setelah pembaruan closeout Fase 6.
4. **Konfigurasi runner ramping & lintas-platform:** **PASS.** Hanya ada 4 file konfigurasi runner di root (`playwright.config.ts`, `playwright.google.config.ts`, `vitest.config.ts`, `vitest.storybook.config.ts`) + `vitest.shims.d.ts`. Pencarian `next\.CMD|node_modules\\\\` di konfigurasi menghasilkan `0` kecocokan; pencarian `127\.0\.0\.1:30[0-9]{2}` di `tests/e2e/**/*.ts` menghasilkan `0` kecocokan.
5. **Audit invariant tersembunyi (§10 Plan):** **PASS.**
   - **Concurrency races di Integration (§10.1):** Diff `git diff 5228c19..5967549 -- tests/integration/` terhadap `Promise.all` / `Promise.allSettled` diperiksa baris demi baris. Seluruh uji balapan dua-koneksi paralel (6 reservasi slot evidence paralel, kuota 50 MiB paralel, `sweep` vs `finalize`, reservasi vs delete, `move_activity_evidence_to_achievement` paralel, `commit_import_batch` paralel, retry import paralel, serta matriks race CV/export/freshness/selection/achievement) tetap utuh; 3 pengurangan pemanggilan `Promise.all` murni berasal dari pemindahan boilerplate `openedClients.map(signOut)` dan `signIn` multi-client ke `tests/integration/support/harness.ts`.
   - **Isolasi env worker dari server web E2E (§10.2):** `buildCleanWebEnv` di `playwright.config.ts` membuang seluruh variabel berawalan `WORKPULSE_{AI,OPENAI,DOCX,GOTENBERG,PDF}_*` sebelum menjalankan `next build` / `next start` pada semua project (termasuk `playwright.google.config.ts`).
   - **Bebas polusi state `beforeAll` (§10.3):** Skenario kuota akumulatif (mis. `quotaOwner` 50 MiB di `tests/integration/evidence.test.ts`), onboarding satu kali, dan akun destruktif (`account-deletion`, `release-restore`) tetap memakai akun terisolasi per skenario.
   - **Jalur manual tanpa AI & mismatch timezone (§10.4):** `tests/e2e/manual-journey.spec.ts` tetap menolak variabel env `AI|OPENAI|ANTHROPIC|GEMINI|LLM`, menguji `Pacific/Pago_Pago` (browser) vs `Pacific/Kiritimati` (profil), memindai teks halaman dari klaim AI (`expectAiFree`), menjalankan bukti ClamAV nyata, dan menguji isolasi dua akun.
   - **Batch SQL dinamis berbasis katalog (§10.5):** `ownerTables()` di `tests/integration/support/harness.ts` membaca `information_schema.columns` secara dinamis (`column_name = 'user_id' and table_schema in ('public', 'internal')` di luar `storage_jobs` dan `account_deletions`), lalu `rowsLeft` dan `sentinelHits` masing-masing mengeksekusi tepat **1 query `UNION ALL`**.
   - **Katalog keamanan rilis & redaction:** `tests/integration/release-ownership.test.ts` (11 test), `tests/integration/release-restore.test.ts` (1 test), `tests/unit/ops.test.ts`, `tests/unit/theme.test.ts` (termasuk guard anti-gradient CSS), dan `tests/unit/i18n.test.ts` seluruhnya utuh.

---

## 2. Eksekusi Ulang Mandiri oleh Reviewer

Seluruh perintah berikut dijalankan ulang secara independen oleh reviewer di worktree `t3-cd693495-c49f430a277ae6d2`:

| Perintah | Exit | Hasil Aktual Reviewer | Durasi Reviewer (s) |
| --- | ---: | --- | ---: |
| `pnpm lint` | `0` | Clean (`eslint . --max-warnings 0`) | `26,28` |
| `pnpm typecheck` | `0` | Clean (`tsc --noEmit`) | `5,46` |
| `pnpm test` (`--project unit`) | `0` | `38/38` file, `1.257/1.257` passed (`6,86s` Vitest; `0` Chromium) | `8,19` |
| `pnpm test:storybook` | `0` | `9/9` file, `42/42` passed (port `61315`, headless Chromium) | `16,82` |
| `pnpm ops:verify-docs` | `0` | `verify-release-docs: ok (37 env vars, 8 metrics, 14 blockers)` | `0,67` |
| `pnpm worker:check` | `0` | `status: "ready"`, 9 registered jobs | `0,59` |
| `pnpm db:test` | `0` | `21/21` file pgTAP, `1.725/1.725` passed (`11s` wallclock `pg_prove`) | `15,40` |
| `pnpm test:integration:release` | `0` | `2/2` file (`release-ownership` 11 + `release-restore` 1 = `12/12` passed) | `66,32` |
| `pnpm test:e2e:release` (`SKIP_BUILD=1`) | `0` | `79` passed, `1` skipped (`T32_RECORD_VIDEO`), `0` failed | `315,77` |
| `pnpm ops:check` | `0` | `status: "ok"`, seluruh 8 metrik bernilai `0` | `< 1,00` |
| `git status --short` (pasca-`e2e:release`) | `0` | Kosong (`0` file screenshot/artefak termodifikasi atau untracked) | — |

*(Catatan positif tambahan saat verifikasi reviewer: ketika `test:e2e:release` sempat dijalankan sebelum container `workpulse-t21-pdf` dinyalakan, `requireRealRenderer()` di `tests/e2e/helpers/workers.ts:89` langsung menolak eksekusi secara eksplisit tanpa pernah fallback ke fake renderer — membuktikan guard integrasi nyata berfungsi sebagaimana mestinya.)*

---

## 3. Temuan Review (P0–P3)

Tidak ditemukan isu **P0**, **P1**, maupun **P2**. Lima catatan **P3** berikut dicatat untuk transparansi:

- **RV1 (P3 — Sinkronisasi nomor port default `auth-google` di dokumentasi; ditutup di Fase 6):** `playwright.google.config.ts` menetapkan port default `DEFAULT_E2E_PORT + 1` = `3101`, tetapi `README.md`, `AGENTS.md`, `docs/AGENTS.md`, dan satu sel tabel `TS01-phase5-full-regression.md` masih menulis `3016`. Diperbaiki pada closeout Fase 6.
- **RV2 (P3 — Rujukan script lama `test:integration:product-events` & prasyarat `workpulse-t21-pdf` untuk `e2e:release`; ditutup di Fase 6):** `AGENTS.md:151` dan `docs/AGENTS.md:151` masih menyebut `pnpm test:integration:product-events` (diganti menjadi `pnpm test:integration tests/integration/product-events.test.ts`) dan bagian Integration/E2E diperjelas bahwa project E2E `release` juga membutuhkan `workpulse-t21-pdf`.
- **RV3 (P3 — Deskripsi isi project `core`, `assisted`, dan `account` di `README.md`; ditutup di Fase 6):** Tabel *Quality gates* di `README.md` diselaraskan persis dengan `testMatch` aktual di `playwright.config.ts` (`evidence.spec.ts` berada di `core`; `manual-journey.spec.ts` dan `m5-pilot-journey.spec.ts` berada di `account`).
- **N1 (P3 — Trade-off durasi `pnpm test` `8,19s` wall / `6,86s` Vitest vs target aspiratif `< 5s`; diterima):** 35 dari 38 file unit selesai dalam `22 ms – 1.827 ms`, sedangkan `document-parsers-renderers.test.ts` (`4,95s`) dan dua suite PDF export mem-boot `worker_threads` OS nyata yang memuat `pdfjs-dist` serta menguji batas heap OOM 32 MiB dan hang timeout 500 ms. Mempertahankan `worker_threads` nyata di `pnpm test` dipilih karena menjaga invariant keamanan DoS parser tanpa butuh Docker.
- **N2 (P3 — Flake navigasi transient pra-eksisting & akun `@example.test` UI signup):** Pelaksana mencatat 1 kejadian timeout 5 detik pada run pertama `tests/e2e/app-frame.spec.ts:220` (`toHaveURL(/\/activity/)` seusai `"Continue without saving"`), yang lulus bersih saat diulang mandiri (`20,1s`) dan pada run penuh `test:e2e:core` (`11/11`). Selain itu `app-frame.spec.ts` dan `auth-profile.spec.ts` sejak awal membuat akun `@example.test` lewat form `/sign-in` tanpa `finally` purge (perilaku pra-TS01). Tidak memblokir `TS01`.

**Keputusan Gate Review:** **PASS — Lanjut dan tutup Fase 6.**
