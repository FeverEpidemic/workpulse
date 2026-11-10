# T34 Fase 0: baseline (sebagian)

- Tanggal: 10 November 2026
- Pelaksana: Claude Sonnet 5.5, sesi cloud (Linux, tanpa Docker)
- Branch: `claude/upbeat-ritchie-4wrvkp`, basis `main` `5228c19` (T33 sudah ter-merge) ditambah merge `origin/claude/t34-mcp-spec` (`2a4f478`).
- Status fase: **SEBAGIAN**. Bagian yang butuh Docker/Supabase lokal belum dikerjakan (lihat "Belum dikerjakan").

## Tujuan

Menetapkan baseline sebelum kode T34 ditulis, dan memverifikasi asumsi plan terhadap `main` terbaru.

## File berubah

- `docs/IMPLEMENTATION_STATUS.md`: entry T34 (TODO) ditambahkan di atas entry T33. Konflik merge hanya urutan entry teratas; keduanya dipertahankan.
- `docs/superpowers/specs/2026-11-06-mcp-server-design.md`, `docs/verification/T34-implementation-plan.md`: masuk lewat merge, isi tidak diubah.
- `docs/verification/T34-phase0-baseline.md`: receipt ini.

## Command dan hasil

| Command | Hasil |
| --- | --- |
| `pnpm install --frozen-lockfile` | exit 0 |
| `pnpm lint` | exit 0 |
| `pnpm typecheck` | exit 0 |
| `pnpm test` | exit 0, **164 file / 1584 test lulus** |
| `ls supabase/migrations \| wc -l` | **38**, terakhir `20261019090000_t26_import_rules_extraction.sql` |
| `ls supabase/tests/database \| wc -l` | **21** file pgTAP |

Migration T34 harus bertimestamp lebih besar dari `20261019090000`. T33 tidak menambah migration (parity tetap 38).

## Verifikasi rujukan file:baris

Semua rujukan di metadata plan cocok dengan `main` saat ini: `config.toml:384` (`[auth.oauth_server]`, `enabled = false`, `allow_dynamic_registration = false`), constraint `capture_mode` di T06:105, `create_activity_idempotent` T06:610, `create_achievement_idempotent` T09:336, `save_achievement` T09 null patch:3, `list_evidence_files` T11:4, `list_demonstrated_skills` T12:130, `begin_account_deletion` T23:140, `purge_account_data` T23:277, `internal.product_events` T24:93, `set_pilot_participant` T24:321, `get_operational_health` T25:20, `internal.charge_ai_usage` ai_usage_limits:142, `createSupabaseServerClient` server.ts:8, pola flag config.ts:97, `getClaims` actions.ts:253, `AiConsentCard` profile-workspace.tsx:73.

## Inventaris

- Definisi terakhir: `purge_account_data` dan `begin_account_deletion` di `20261009090000_t23_account_deletion.sql`; `save_achievement` di `20260922110000_t09_achievement_null_patch.sql`; `get_operational_health` di `20261012090000_t25_operational_health.sql`.
- `capture_mode` di sisi TS hanya muncul sebagai `string` di `src/server/supabase/database.types.ts`; belum ada union literal yang perlu diperluas dengan `'mcp'`. Tipe ini perlu digenerate ulang setelah migration Fase 2.

## Selisih dari plan

1. **Nomor decision.** Plan menyebut `0044`. Nomor itu sudah dipakai T33 (`docs/decisions/0044-t33-cv-multi-select.md`). Decision T34 memakai **0045**.
2. **Versi Node.** `package.json` meminta Node `>=24.18.0 <25`; sesi ini Node `v22.23.4` (pnpm hanya memberi WARN). Lint, typecheck, dan unit test tetap lulus, tapi angka ini belum berasal dari Node yang diminta.
3. **Lingkungan.** Plan §0.1 ditulis untuk Windows + PowerShell + Docker Desktop. Sesi ini Linux tanpa Docker daemon dan tanpa `supabase` CLI di PATH.
4. **Basis.** Plan menyebut worktree `claude/t34-mcp`; sesi ini bekerja langsung di branch yang ditetapkan sesi (`claude/upbeat-ritchie-4wrvkp`).

## Belum dikerjakan (blocker: tidak ada Docker)

- `pnpm db:test`, `pnpm db:lint`, `pnpm worker:check`
- `pnpm test:e2e:release` dan `pnpm test:integration:release`
- `pnpm test:perf` (baseline `T34-perf-before.json`)
- Cek dokumentasi Supabase CLI 2.117 soal `[auth.oauth_server]` dan `pgrst.db_pre_request`

## Blocker untuk fase berikutnya

- **Fase 1 (spike OAuth)** butuh stack Supabase lokal, tunnel HTTPS dari pemilik produk, dan client asli (claude.ai, ChatGPT). Tidak bisa dikerjakan di sesi cloud ini, dan sesuai plan hanya dimulai setelah pemilik memastikan tidak ada sesi lain yang memakai stack bersama.
- **Fase 2 (database, pgTAP)** juga butuh Supabase lokal, dan plan melarang memulainya sebelum keputusan pemilik di akhir Fase 1.

## Langkah berikutnya

Pemilik produk memilih: (a) menjalankan Fase 0 sisa dan Fase 1 di mesin lokal, atau (b) menyediakan lingkungan cloud dengan Docker. Fase 2 menunggu keputusan pendekatan A/B dari spike.
