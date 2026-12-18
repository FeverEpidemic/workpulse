# TS01 Perampingan dan Percepatan Arsitektur Test Suite: Catatan Acceptance

- Tanggal: 18 Desember 2026
- Status: **DONE** (acceptance lokal), ditandai reviewer saat closeout Fase 6 pada 18 Desember 2026.
- Branch: `t3/ts01-test-suite-slimming`, base `origin/main` `5228c19f351b13c6e77d2c661cbff55e0e777e2c`.
- Pelaksana Fase 0–5: `gemini-4-hydrogen-xhigh` (`antigravity_river/gemini-4-hydrogen`, Reasoning Extra).
- Reviewer Gate & Closeout Fase 6: `gemini-4-carbon`.
- Decision: [0045](../decisions/0045-ts01-test-suite-slimming.md). Spec: [2026-12-18-test-suite-slimming-design.md](../superpowers/specs/2026-12-18-test-suite-slimming-design.md). Rencana: [TS01-implementation-plan.md](TS01-implementation-plan.md).
- Receipt bertahap: [Fase 0](TS01-phase0-baseline.md), [Fase 1](TS01-phase1-runners-ci.md), [Fase 2](TS01-phase2-unit-consolidation.md), [Fase 3](TS01-phase3-e2e-slimming.md), [Fase 4](TS01-phase4-integration-slimming.md), [Fase 5](TS01-phase5-full-regression.md).
- Gate review: [TS01-gate-review.md](TS01-gate-review.md) — **PASS** (`0` P0–P2; `RV1`–`RV3` P3 sinkronisasi dokumentasi ditutup pada Fase 6).

---

## 1. Perbandingan Kuantitatif Awal vs Akhir

### 1.1 Inventaris File, Baris Kode & Script

| Layer / Ruang Lingkup | Baseline (`5228c19`) | Akhir (`TS01`) | Perubahan |
| --- | ---: | ---: | ---: |
| `playwright*.config.ts` (root) | 22 file (`690` / `742` baris) | **2 file** (`135` / `144` baris) | **-90,9%** file |
| `vitest*.config.ts` + `vitest.shims.d.ts` | 6 file (`129` / `138` baris) | **3 file** (`117` / `122` baris) | **-50,0%** file |
| `tests/unit/**` | 158 file (`14.347` / `16.322` baris) | **42 file** (`13.177` / `14.853` baris) | **-73,4%** file |
| `tests/integration/**` | 35 file (`11.475` / `12.784` baris) | **24 file** (`10.418` / `11.603` baris) | **-31,4%** file |
| `tests/e2e/**` | 36 file (`11.403` / `12.556` baris) | **30 file** (`10.433` / `11.535` baris) | **-16,7%** file |
| `supabase/tests/database/*.test.sql` | 21 file (`10.286` / `11.265` baris) | **21 file** (`10.286` / `11.265` baris) | `0%` (utuh) |
| `tests/{pdf,perf,live,ops}` + fixtures + `*.stories.*` | 19 file (`2.130` / `2.320` baris) | **20 file** (`2.216` / `2.421` baris) | `+1` (`tests/ops/verify-release-docs.ts`) |
| **Total Test & Config** | **297 file** (`50.460` / `56.127` baris) | **142 file** (`46.782` / `51.943` baris) | **-52,2%** file (`-4.184` baris total) |
| Script `package.json` | `49` `test*` / `67` total | **16 `test*`** / **35 total** | **-67,3%** script `test*` |

### 1.2 Durasi Eksekusi Nyata

| Perintah | Exit | Hasil | Baseline (s) | Fase 5 (s) | Gate Review (s) | Penghematan |
| --- | ---: | --- | ---: | ---: | ---: | --- |
| `pnpm lint` | `0` | Clean (`--max-warnings 0`) | `35,40` | `19,76` | `26,28` | -25% s.d. -44% |
| `pnpm typecheck` | `0` | Clean (`tsc --noEmit`) | `21,08` | `7,53` | `5,46` | -64% s.d. -74% |
| `pnpm test` (`unit`) | `0` | `38` file, `1.257` passed (`0` Chromium) | `13,33` *(gagal `EACCES`)* | `8,37` (`7,12` Vitest) | `8,19` (`6,86` Vitest) | Hijau & bebas browser |
| `pnpm test:storybook` | `0` | `9` file, `42` passed (port `61315`) | *(tertanam di unit)* | `18,66` | `16,82` | Terisolasi |
| `pnpm ops:verify-docs` | `0` | `37 env vars, 8 metrics, 14 blockers` | *(tertanam di unit)* | `0,73` | `0,67` | Mandiri |
| `pnpm worker:check` | `0` | `9` registered jobs | `1,07` | `0,69` | `0,59` | Stabil |
| `pnpm build` | `0` | Production Next.js build | `24,72` | `25,30` | — | Stabil |
| `pnpm db:lint` | `0` | `0` error | `10,19` | `2,14` | — | -79,0% |
| `pnpm db:test` | `0` | `21/21` file, `1.725/1.725` pgTAP | `59,42` | `13,62` | `15,40` | -74% s.d. -77% |
| `pnpm test:pdf` | `0` | `1` file, `46/46` passed (`workpulse-t21-pdf`) | — | `28,59` | — | Clean |
| `pnpm test:integration` (penuh) | `0` | `22/22` file, `266/266` passed | `709,76` *(3 subset)* | `768,22` *(22 file)* | — | `account-deletion`: `295s → 53,4s` (**-81,9%**) |
| `pnpm test:integration:release` | `0` | `2/2` file, `12/12` passed | `146,93` | `60,52` | `66,32` | **-55% s.d. -59%** |
| `pnpm test:e2e:build` | `0` | Build produksi tunggal | `22x` per spec | `23,30` | — | 1x build untuk semua project |
| `pnpm test:e2e` (`smoke`) | `0` | `2/2` passed (`SKIP_BUILD=1`) | `75,99` | `4,80` | — | **-93,7%** |
| `pnpm test:e2e:core` | `0` | `11/11` passed | *(terpecah)* | `169,34` | — | Clean |
| `pnpm test:e2e:assisted` | `0` | `41/41` passed | *(terpecah)* | `227,77` | — | Clean |
| `pnpm test:e2e:cv` | `0` | `38/38` passed | `154,12` *(1 spec)* | `232,56` *(3 spec)* | — | Clean |
| `pnpm test:e2e:account` | `0` | `9/9` passed | *(terpecah)* | `127,50` | — | Clean |
| `pnpm test:e2e:release` | `0` | `79` passed, `1` skipped | `786,59` | `305,73` | `315,77` | **-59,9% s.d. -61,1%** |
| `pnpm test:e2e:auth-google` | `0` | `17/17` passed | `65,01` | `41,13` | — | **-36,7%** |
| `pnpm test:perf` | `0` | `3/3` passed (`pass: true`) | — | `110,23` | — | Read p95 `124,6–194,2 ms`, Save p95 `80,7–101,2 ms` |
| `pnpm ops:check` | `0` | `status: "ok"`, semua 8 metrik `0` | `0` | `0` | `0` | `0` bocoran akun/job |

---

## 2. Bukti 12 Kriteria Acceptance (§1 Plan)

1. **Nol perubahan kode produk & pgTAP:** Terbukti (`git diff origin/main -- src/ workers/ supabase/ tests/pdf/ tests/perf/ tests/live/` = `0` baris).
2. **Konfigurasi runner ramping & lintas-platform:** Terbukti (`playwright.config.ts`, `playwright.google.config.ts`, `vitest.config.ts`, `vitest.storybook.config.ts`, dan `vitest.shims.d.ts`; `0` kemunculan `next.CMD` atau `node_modules\\`).
3. **Satu kali build E2E & bebas hardcode port:** Terbukti (`0` kemunculan `127.0.0.1:30xx` di `tests/e2e/**/*.ts`; `WORKPULSE_E2E_SKIP_BUILD=1` terverifikasi lintas seluruh project).
4. **Unit suite paralel & bebas Chromium (`<= 45` file):** Terbukti (`158 → 42` file, `1.257/1.257` lulus tanpa Chromium dalam `6,86–7,12s` Vitest / `8,19–8,37s` wall; selisih terhadap target `< 5s` diterima pada Gate Review N1 karena 10 `worker_threads` `pdfjs-dist` nyata di `document-parsers-renderers.test.ts`).
5. **Storybook & pemeriksa dokumen terpisah:** Terbukti (`pnpm test:storybook` = `42/42`; `pnpm ops:verify-docs` = `0`; `readFileSync` di `tests/unit/` hanya di `theme.test.ts` dan `ops.test.ts`).
6. **Working tree bersih seusai E2E:** Terbukti (`git status --short` kosong seusai `account`, `release`, dan `auth-google`; penulisan PNG `WORKPULSE_WRITE_SHOTS=1` terverifikasi opt-in).
7. **Eliminasi sleep waktu dinding di `release` (`>= 50%` lebih cepat):** Terbukti (`786,59s → 305,73s / 315,77s`, penghematan **-59,9% s.d. -61,1%** lewat `page.clock` dan deduplikasi loop T30).
8. **Batching SQL & konsolidasi Integration (`<= 25` file):** Terbukti (`35 → 24` file dengan `tests/integration/support/harness.ts`; `rowsLeft` dan `sentinelHits` memakai 1 query `UNION ALL` dinamis dari `information_schema.columns`).
9. **Jaminan keamanan, konkurensi & katalog utuh:** Terbukti (`db:lint`, `db:test` `1.725/1.725`, `test:integration` `266/266` termasuk seluruh race `Promise.all`/`Promise.allSettled`, `release-ownership`, `release-restore`, `test:pdf` `46/46`, `test:perf` `pass: true`).
10. **Kesehatan operasional database bersih:** Terbukti (`pnpm ops:check` exit `0`, seluruh 8 metrik `0`, `0` akun `@workpulse.test` baru bocor).
11. **Workflow CI bersih:** Terbukti (`.github/workflows/ci.yml` bebas instalasi Chromium ganda dan filter `release_docs`, menjalankan `pnpm ops:verify-docs` serta 2 batch Vitest integration di job `database`).
12. **Gate dasar & paritas dokumen:** Terbukti (`pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm worker:check` exit `0`; `AGENTS.md` dan `docs/AGENTS.md` identik byte-for-byte).
