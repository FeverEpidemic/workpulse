# TS01 — Fase 0 Receipt: Baseline Kuantitatif & Benchmark Waktu Awal

- Tanggal: 2026-12-18
- Branch: `t3/ts01-test-suite-slimming`
- Base commit (`origin/main`): `5228c19f351b13c6e77d2c661cbff55e0e777e2c` (PR #43, T33 merged)
- Lingkungan lokal: Windows 10/11 Pro (PowerShell 5.1), Node `v24.18.0`, pnpm `11.19.0`, Supabase stack (`storage-api:v1.80.2`), container pendukung `workpulse-t10-clamav` (`:13310`, healthy), `workpulse-t15-gotenberg` (`:13400`), `workpulse-t21-pdf` (`:13401`).

## 1. Tujuan Fase

Merekam baseline kuantitatif file, baris kode, jumlah script `package.json`, dan durasi eksekusi aktual (`Measure-Command`) sebelum satu pun konfigurasi runner atau file test diubah.

## 2. Inventaris Baseline (Sebelum Edit)

| Layer / Lokasi | File | Baris Non-Kosong | Baris Total (`wc -l`) | Panggilan `it`/`test` Statis | Catatan |
| --- | ---: | ---: | ---: | ---: | --- |
| `playwright*.config.ts` (root) | 22 | 690 | 742 | — | 21 config hardcode `node_modules\\.bin\\next.CMD` pada port 3000–3018 |
| `vitest*.config.ts` + `vitest.shims.d.ts` | 6 | 129 | 138 | — | `maxWorkers: 1` di unit; `storybook` tertanam di `vitest.config.ts` |
| `tests/unit/**` | 158 | 14.347 | 16.322 | 1.277 | Termasuk 3 fixture (`cv-fixtures.ts`, `fixtures/parser-*-thread.ts`) + 15 file `readFileSync`/`readdirSync` |
| `tests/integration/**` | 35 | 11.475 | 12.784 | 247 | Termasuk 4 file support/stub (`account-deletion-support`, `cv-export-support`, `ai-usage-support`, `openai-stub`) |
| `tests/e2e/**` | 36 | 11.403 | 12.556 | 189 | 28 spec + 8 helper; 15 spec meng-hardcode `127.0.0.1:30xx` |
| `supabase/tests/database/*.test.sql` | 21 | 10.286 | 11.265 | 1.725 | Suite pgTAP (dipertahankan 100%) |
| `tests/{pdf,perf,live}` + `tests/*-fixtures.ts` + `src/**/*.stories.*` | 19 | 2.130 | 2.320 | — | 3 PDF (`833`/`910`), 4 Perf (`683`/`742`), 1 Live (`125`/`141`), 2 fixtures (`265`/`293`), 9 stories (`224`/`234`) |
| **Total Test & Config** | **297** | **50.460** | **56.127** | — | vs **318** file `src/` (`39.355` non-blank / `42.832` total) + **14** file `workers/` (`2.149` / `2.361`) |
| `package.json` scripts | — | — | — | — | **49** script `test*` dari **67** total script |

## 3. Pengukuran Eksekusi Aktual (`Measure-Command`)

| Perintah | Exit | Hasil | Durasi (s) | Catatan |
| --- | ---: | --- | ---: | --- |
| `pnpm ops:check` (awal & akhir) | 0 | `status: "ok"`, semua 8 metrik `0` | — | Diverifikasi sebelum dan sesudah sampel integration/E2E |
| `pnpm lint` | 0 | Clean (`--max-warnings 0`) | 35,40 | — |
| `pnpm typecheck` | 0 | Clean (`tsc --noEmit`) | 21,08 | — |
| `pnpm worker:check` | 0 | 9 registered jobs ready | 1,07 | — |
| `pnpm build` | 0 | Production build clean | 24,72 | — |
| `pnpm test` | 1 | Gagal startup `EACCES ::1:63315` | 13,33 | Embedded `storybook` project mencoba bind default browser port `63315` yang masuk Windows Hyper-V excluded port range (`63265–63364`); `--project 0` juga gagal karena project unit tidak bernama |
| `pnpm db:lint` | 0 | `{"results":[],"message":"db lint"}` | 10,19 | — |
| `pnpm db:test` (run awal sebelum cleanup receipt >30 hari) | 1 | 20/21 ok; `account_deletion.test.sql` gagal 3/103 (`91–93`) | 71,37 | Database lokal bersama menyimpan 844 receipt `completed` Oct–Nov 2026 (>30 hari) sehingga `prune_account_deletion_receipts(100)` mengembalikan `100` (pola M5-N3) |
| `pnpm db:test` (setelah `account-deletion` worker memangkas receipt >30 hari) | 0 | **21/21 file, 1.725/1.725 passed** | 59,42 | 54 wallclock secs di `pg_prove` |
| `pnpm test:integration:account-deletion` | 0 | 2 file, 15/15 passed | 333,29 | Vitest duration `330.21s` (`account-deletion` 295s, `retention` 28s) |
| `pnpm test:integration:cv-export` | 0 | 3 file, 35/35 passed | 229,54 | Vitest duration `226.73s` (`cv-export` 133s, `cv-export-preview` 45s, `cv-export-renderer-real` 45s) |
| `pnpm test:integration:release` | 0 | 2 file, 12/12 passed | 146,93 | Vitest duration `145.09s` (`release-ownership` 112,6s, `release-restore` 30,1s) |
| `pnpm test:e2e` (`smoke`) | 0 | 2/2 passed | 75,99 | Termasuk `next build` + `next start` |
| `pnpm test:e2e:release` | 0 | 86 passed, 1 skipped | 786,59 | 13,1 menit (`release-a11y.spec.ts` 6,9 menit termasuk loop ganda T30 + wait 35s) |
| `pnpm test:e2e:cv-export` | 0 | 12/12 passed | 154,12 | 2,5 menit termasuk `next build` + 14 subprocess worker |
| `pnpm test:e2e:auth-google` | 0 | 17/17 passed | 65,01 | 1,1 menit termasuk `next build` |

## 4. Kebersihan Pasca-Fase 0

- Screenshot yang tertimpa di `docs/verification/{T22,T25,T29,T30,T31}-screenshots/` dikembalikan via `git checkout -- docs/verification/`.
- `pnpm ops:check` keluar `0` (seluruh 8 metrik bernilai `0`).

## 5. Langkah Berikutnya

Lanjut ke **Fase 1**: konsolidasi runner Vitest (`6 → 2` + shim), Playwright (`22 → 2`), penghapusan hardcode `127.0.0.1:30xx` dan `next.CMD`, pemindahan `release-docs.test.ts` ke `tests/ops/verify-release-docs.ts`, serta pembaruan `package.json` dan `.github/workflows/ci.yml`.
