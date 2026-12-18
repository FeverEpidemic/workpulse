# TS01 — Fase 5 Receipt: Regresi Penuh, Benchmark Akhir & Sinkronisasi Dokumentasi

- Tanggal: 2026-12-18
- Branch: `t3/ts01-test-suite-slimming`
- Base (`origin/main`): `5228c19f351b13c6e77d2c661cbff55e0e777e2c`
- Lingkungan lokal: Windows (`AMD Ryzen 7 PRO 5850U`, `16` core, `15 GiB` RAM), Node `v24.18.0`, pnpm `11.19.0`, Supabase CLI `2.117.0` (PostgreSQL `17.11`), container `workpulse-t10-clamav` (`:13310`), `workpulse-t15-gotenberg` (`:13400`), `workpulse-t21-pdf` (`:13401`).

## 1. Perbandingan Kuantitatif: Baseline Fase 0 vs Hasil Akhir Fase 5

### 1.1 Inventaris File, Baris & Script

| Layer / Lokasi | File (Awal → Akhir) | Baris Non-Kosong | Baris Total (`wc -l`) | Catatan |
| --- | ---: | ---: | ---: | --- |
| `playwright*.config.ts` (root) | 22 → **2** (**-90,9%**) | 690 → **135** | 742 → **144** | Lintas platform (`node node_modules/next/dist/bin/next`), port `3100`/`3016`, `WORKPULSE_E2E_SKIP_BUILD=1` |
| `vitest*.config.ts` + `vitest.shims.d.ts` | 6 → **3** (**-50,0%**) | 129 → **117** | 138 → **122** | `vitest.config.ts` (`projects`), `vitest.storybook.config.ts`, `vitest.shims.d.ts` |
| `tests/unit/**` | 158 → **42** (**-73,4%**) | 14.347 → **13.177** | 16.322 → **14.853** | 38 file test + 4 helper/fixture; `readFileSync` hanya di `theme.test.ts` & `ops.test.ts`; 1.257 test berjalan paralel multi-core tanpa browser |
| `tests/integration/**` | 35 → **24** (**-31,4%**) | 11.475 → **10.418** | 12.784 → **11.603** | 22 file test (`266` executed tests) + 2 helper (`support/harness.ts`, `openai-stub.ts`); semua race `Promise.all`/`allSettled`, redaction, dan katalog tetap utuh |
| `tests/e2e/**` | 36 → **30** (**-16,7%**) | 11.403 → **10.433** | 12.556 → **11.535** | 26 spec (`198` executed cases) + 4 helper; `0` hardcode `:30xx`, `storageState` caching, `page.clock`, screenshot opt-in `WORKPULSE_WRITE_SHOTS=1` |
| `supabase/tests/database/*.test.sql` | 21 → **21** (0%) | 10.286 → **10.286** | 11.265 → **11.265** | 1.725 assertion pgTAP dipertahankan 100% tanpa perubahan |
| `tests/{pdf,perf,live,ops}` + fixtures + `*.stories.*` | 19 → **20** (+1 ops) | 2.130 → **2.216** | 2.320 → **2.421** | `tests/ops/verify-release-docs.ts` dipindah dari unit; `tests/pdf`, `tests/perf`, `tests/live`, `src/` tetap **0** perubahan |
| **Total Test & Config** | **297 → 142 (-52,2%)** | **50.460 → 46.782 (-3.678)** | **56.127 → 51.943 (-4.184)** | Fokus TypeScript (`root cfg + unit + integration + e2e`): **257 → 101 file (-60,7%)**, **38.044 → 34.280 baris non-kosong (-9,9%)** |
| `package.json` scripts | **49 → 16 `test*` (-67,3%)** | **67 → 35 total (-47,8%)** | — | Selaras di `README.md`, `AGENTS.md`, `docs/AGENTS.md`, `.github/workflows/ci.yml` |

### 1.2 Pengukuran Waktu Dinding Aktual (Fase 0 vs Fase 5)

| Perintah | Exit | Hasil Fase 5 | Durasi Baseline (s) | Durasi Akhir (s) | Perubahan |
| --- | ---: | --- | ---: | ---: | --- |
| `pnpm lint` | 0 | Clean (`--max-warnings 0`) | 35,40 | **19,76** | -44,2% |
| `pnpm typecheck` | 0 | Clean (`tsc --noEmit`) | 21,08 | **7,53** | -64,3% |
| `pnpm test` (`unit`) | 0 | 38 file, 1.257 passed (Vitest 7,12s; `0` Chromium) | 13,33 *(gagal EACCES)* | **8,37** | Sehat & bebas Chromium *(catatan di §4)* |
| `pnpm test:storybook` | 0 | 9 stories, 42 passed (Vitest 10,57s) | *(menyatu di unit)* | **18,66** | Terisolasi |
| `pnpm ops:verify-docs` | 0 | `37 env vars, 8 metrics, 14 blockers` | *(menyatu di unit)* | **0,73** | Instan |
| `pnpm worker:check` | 0 | 9 registered jobs ready | 1,07 | **0,69** | -35,5% |
| `pnpm build` | 0 | Production build clean | 24,72 | **25,30** | Stabil |
| `pnpm db:lint` | 0 | `{"results":[],"message":"db lint"}` | 10,19 | **2,14** | -79,0% |
| `pnpm db:test` | 0 | 21/21 file, 1.725/1.725 passed | 59,42 | **13,62** | -77,1% |
| `pnpm test:pdf` | 0 | 1 file, 46/46 passed (Vitest 27,43s) | *(tidak diukur)* | **28,59** | Clean |
| `pnpm test:integration` (penuh, 22 file) | 0 | 22/22 file, **266/266 passed** (`767,06s` Vitest) | 709,76 *(hanya 3 subset)* | **768,22** *(seluruh 22 file)* | `account-deletion` 53,4s (`295s` → **-81,9%**); `release` `60,52s` vs `146,93s` |
| `pnpm test:e2e:build` | 0 | Next production build (sekali) | 22x per spec | **23,30** | 1x build untuk 6 project + auth-google |
| `pnpm test:e2e` (`smoke`) | 0 | 2/2 passed | 75,99 | **4,80** | **-93,7%** |
| `pnpm test:e2e:core` | 0 | 11/11 passed (`1` flake 5s diamati pada run awal §4) | *(terpecah)* | **169,34** | Clean |
| `pnpm test:e2e:assisted` | 0 | 41/41 passed | *(terpecah)* | **227,77** | Clean |
| `pnpm test:e2e:cv` | 0 | 38/38 passed | 154,12 *(hanya cv-export)* | **232,56** *(3 spec)* | Clean |
| `pnpm test:e2e:account` | 0 | 9/9 passed (termasuk `m5-pilot-journey`) | *(terpecah)* | **127,50** | Clean |
| `pnpm test:e2e:release` | 0 | 79 passed, 1 skipped (`T32_RECORD_VIDEO`) | 786,59 | **305,73** | **-61,1%** (`page.clock` + hapus loop duplikat) |
| `pnpm test:e2e:auth-google` | 0 | 17/17 passed | 65,01 | **41,13** | **-36,7%** |
| `pnpm test:perf` (`WORKPULSE_PERF_OUT` temp) | 0 | 3/3 passed (`pass: true`, p95 read 124,6–194,2 ms; save 80,7–101,2 ms) | *(tidak diukur)* | **110,23** | Clean, tanpa mengotori repo |
| `pnpm ops:check` | 0 | `status: "ok"`, semua 8 metrik `0` | 0 | **0** bocoran | `BEFORE_WP_USERS=47`, `AFTER_WP_USERS=47` |

## 2. Verifikasi 12 Kriteria Acceptance (§1 Plan)

1. **Nol perubahan kode produk & pgTAP:** `git diff origin/main -- src/ workers/ supabase/ tests/pdf/ tests/perf/ tests/live/` menghasilkan **0 baris** (kecuali penghapusan perubahan di luar scope; `PROD_DIFF=0`).
2. **Konfigurasi runner ramping & lintas-platform:** Di root hanya terdapat 4 file config (`playwright.config.ts`, `playwright.google.config.ts`, `vitest.config.ts`, `vitest.storybook.config.ts`) + `vitest.shims.d.ts` (`ROOT_CFGS=5`). `Select-String` terhadap `next\.CMD|node_modules\\\\` menghasilkan **0 kecocokan** (`WIN_CMD=0`).
3. **Satu kali build E2E & bebas hardcode port:** `Select-String` `127\.0\.0\.1:30[0-9]{2}` di `tests/e2e/**/*.ts` menghasilkan **0 kecocokan** (`E2E_PORT_HITS=0`). Seluruh 6 project E2E + `test:e2e:auth-google` berjalan sukses dengan `WORKPULSE_E2E_SKIP_BUILD=1` sesudah `pnpm test:e2e:build` tunggal.
4. **Unit suite paralel & bebas Chromium:** `pnpm test` berjalan tanpa Chromium, `tests/unit/**` turun `158 → 42` file (`<= 45`), lulus `1.257/1.257` test dalam **`8,37s` wall (`7,12s` Vitest)**. *(Catatan Gate Review: lebih lambat dari target ideal `< 5 detik` karena `tests/unit/document-parsers-renderers.test.ts` menjalankan 10 worker thread OS nyata yang mengimpor `pdfjs-dist` (`5,29s`) ditambah cold transform Vite di Windows.)*
5. **Storybook & pemeriksa dokumen terpisah:** `pnpm test:storybook` lulus (`9` file / `42` test, `18,66s`) dan `pnpm ops:verify-docs` lulus (`37 env vars, 8 metrics, 14 blockers`, `0,73s`). `readFileSync`/`readdirSync` di `tests/unit/` hanya tersisa di `ops.test.ts` dan `theme.test.ts`.
6. **Working tree bersih seusai E2E:** Setelah `account`, `release`, dan `auth-google`, `git status --short docs/verification` menunjukkan **0 file PNG/WebM** termodifikasi. Saat diuji dengan `WORKPULSE_WRITE_SHOTS=1` pada `-g "S12 states at 360px in light"`, 3 PNG `docs/verification/T23-screenshots/` tertulis (`exit 0`), lalu dikembalikan bersih dengan `git checkout -- docs/verification/T23-screenshots/`.
7. **Eliminasi sleep waktu dinding di `release`:** `pnpm test:e2e:release` memakai `page.clock` dan menghapus loop duplikat, memangkas durasi `786,59s → 305,73s` (**-61,1%**, melampaui target `>= 50%`).
8. **Batching SQL & reuse akun Integration:** `tests/integration/support/harness.ts` menggantikan 3 file support lama (`account-deletion-support`, `cv-export-support`, `ai-usage-support`) dan boilerplate 21 file; `rowsLeft` & `sentinelHits` mengeksekusi **1 query `UNION ALL` dinamis**; jumlah file turun `35 → 24` (`<= 25`).
9. **Jaminan keamanan & katalog utuh:** `pnpm db:lint`, `pnpm db:test` (`21/21`, `1.725`), `pnpm test:integration` (`22/22`, `266` test termasuk `release-ownership` & `release-restore` serta seluruh race `Promise.all`/`allSettled`), `pnpm test:pdf` (`46/46`), dan `pnpm test:perf` (`pass: true`) seluruhnya exit `0` tanpa pelemahan assertion.
10. **Kesehatan operasional database bersih:** `pnpm ops:check` exit `0` dengan semua 8 metrik `0`; jumlah akun `@workpulse.test` di `auth.users` sebelum dan sesudah seluruh regresi tetap `47 → 47` (`0` kebocoran akun test baru; 47 baris lama berasal dari Okt–Nov 2026 sebelum TS01).
11. **Workflow CI bersih:** `.github/workflows/ci.yml` telah diverifikasi bebas instalasi Chromium ganda di `checks`, bebas filter `release_docs`, dan menjalankan integration Supabase-only (`account-deletion` + `retention`, lalu `pnpm test:integration:ci`) di `database` dalam 2 proses Vitest.
12. **Gate dasar & paritas dokumen:** `pnpm lint`, `pnpm typecheck`, `pnpm build`, `pnpm worker:check` exit `0`; `README.md`, `AGENTS.md`, `docs/AGENTS.md`, dan 3 runbook (`T10`, `T15`, `T21`) telah diperbarui; `git diff --no-index AGENTS.md docs/AGENTS.md` menghasilkan **0 perbedaan** (`PARITY_EXIT=0`).

## 3. Perubahan Dokumentasi Fase 5

- `README.md` (tabel *Quality gates* serta rujukan test Storage/Activity/Evidence/Core).
- `AGENTS.md` & `docs/AGENTS.md` (bagian *Verifikasi*, identik byte-for-byte).
- `docs/verification/T10-scanner-runbook.md`, `docs/verification/T15-renderer-runbook.md`, `docs/verification/T21-pdf-renderer-runbook.md` (mengganti nama script/file lama agar selaras pasca-konsolidasi, dibuktikan dengan `pnpm ops:verify-docs` = `0`).

## 4. Catatan Kejadian Selama Regresi untuk Gate Review

1. **Durasi `pnpm test` (`8,37s` wall / `7,12s` Vitest vs target `< 5s`):** Seluruh suite murni domain/UI selesai `< 1s`, namun 3 file yang menjalankan `parseInThread` (`worker_threads` terisolasi yang memuat `pdfjs-dist` dari awal per thread, hingga `5,29s` di `document-parsers-renderers.test.ts`) mendorong waktu dinding total melampaui batas `5s` pada runner Windows lokal ini.
2. **Satu flake transient pada run awal `test:e2e:core` (`tests/e2e/app-frame.spec.ts:220`):** Pada eksekusi pertama `core`, navigasi `page.goBack()` via `"Continue without saving"` menampilkan status `alert: Loading activity…` melebihi timeout default `5.000ms` pada `expect(page).toHaveURL(/\/activity(?:\?.*)?$/)`. Test tersebut lulus bersih ketika dijalankan ulang tersendiri (`20,1s`) dan saat run penuh `test:e2e:core` berikutnya (`11/11` passed, `169,34s`). File `app-frame.spec.ts` sengaja tidak diubah untuk menjaga integritas assertion.
3. **YAML parser lokal:** Python `pyyaml` tidak terpasang secara lokal (`NO_PYYAML`), sehingga struktur YAML `.github/workflows/ci.yml` diperiksa secara langsung di repo.

**Status:** Menunggu **Gate Review read-only (§9)** sebelum Fase 6.
