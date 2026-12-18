# WorkPulse

Private career workspace (MVP v0.1). A user records activities, reviews and confirms
achievements, selects data into one master CV, and downloads a PDF. The manual path must
keep working with AI unavailable.

Status: **T01–T24 done locally; Gates M2, M3 and M4 passed; T25 (regression and release handoff) done: local release evidence complete and staging verified, with hosted p95 deferred by the product owner as a production blocker; not production-ready. Pilot AI usage limits (decision 0032), T26 CV import without AI (decision 0033), T27 mobile bottom tab bar (decision 0035), T28 import mode choice on every upload (decision 0038), T29 Google sign-in behind a flag (decision 0039), T30 motion and loading feedback (decision 0040), T31 floating mobile tab bar (decision 0041) T32 public landing page with draft privacy and terms pages (decision 0042) and T33 multi-select in the CV "Available to add" lists (decision 0044) done locally.** Auth/profile,
app frame, Activity capture, Projects and context, manual Achievements/Skills, Evidence,
Dashboard/Timeline, AI jobs with consent, detection/refinement review, and CV import (staging, commit, and the S03 review screen) are
implemented. Evidence covers atomic slot/byte reservation, private Storage, signature/MIME/size
checks, real ClamAV screening through the durable worker (T10), and the attachment UI on Activity,
Achievement, and Project detail screens with upload/scan polling, retry, authorized download,
named remove, and atomic move of `ready` Activity evidence to its derived Achievement (T11).
Unit, pgTAP, PostgreSQL/Storage/scanner integration, browser/Axe, worker, lint, typecheck, and
production build checks pass locally; nothing is deployed. The master CV (T18 schema and selection, T19 S13 builder with wording overrides, T20 freshness review and source-delete invalidation) is implemented, T21 adds the PDF export
backend, T22 adds the S14 preview and export page with real-renderer PDF QA, T23 adds account deletion and retention, and T24 adds pilot product events and the performance measurement. See
[`docs/IMPLEMENTATION_PLAN.md`](docs/IMPLEMENTATION_PLAN.md) for the task list and
[`docs/IMPLEMENTATION_STATUS.md`](docs/IMPLEMENTATION_STATUS.md) for the current checkpoint.

## Requirements

| Tool | Version | Notes |
| --- | --- | --- |
| Node.js | 24.18.0 (`>=24.18.0 <25`) | `engines` field; the pinned patch is what T01 was verified on |
| pnpm | 11.19.0 | pinned through `packageManager`; enable the Corepack shim once with `corepack enable --install-directory "$env:APPDATA\npm" pnpm` |
| Docker Desktop | current | required only for the local Supabase stack (`pnpm db:*`) |
| Supabase CLI | 2.117.0 | installed as a devDependency; use it through the `pnpm db:*` scripts |

Lint, typecheck, unit tests, and build can run without Supabase credentials. Activity
integration and browser acceptance use the local Supabase stack and require `.env.local`.

## Setup

```powershell
pnpm install --frozen-lockfile
```

Copy `.env.example` to `.env.local` when you need local Supabase values. `.env*` files are
git-ignored except the template, and the template holds variable names only — never commit
credentials. The Activity browser test provisions local test accounts and context records,
then removes them in `finally`; run it against the local stack only.

## Quality gates

| Command | What it does |
| --- | --- |
| `pnpm dev` | Next.js development server on `http://localhost:3000` |
| `pnpm start` | Serve the production build (`pnpm build` first) |
| `pnpm lint` | ESLint flat config, `--max-warnings 0` |
| `pnpm typecheck` | `tsc --noEmit` (TypeScript strict, `noUncheckedIndexedAccess`) |
| `pnpm test` | Parallel Vitest unit suite (`tests/unit`, Node-only, no Chromium) |
| `pnpm test:storybook` | Browser Vitest suite for Storybook component stories (`vitest.storybook.config.ts`) |
| `pnpm test:integration` | Full local Supabase, Storage, ClamAV (`:13310`), and Gotenberg (`:13400` / `:13401`) integration suite (`tests/integration`, 22 test files) |
| `pnpm test:integration:ci` | Supabase-only subset (12 suites matching GitHub Actions CI, no ClamAV or Gotenberg) |
| `pnpm test:integration:release` | T25 release catalog ownership and restore replay integration suites (`release-ownership.test.ts`, `release-restore.test.ts`) |
| `pnpm test:pdf` | T22 PDF QA against the real Chromium renderer `workpulse-t21-pdf` (`WORKPULSE_PDF_GOTENBERG_URL`, no database, no fake fallback) |
| `pnpm test:perf` | T24 p95 reads and saves on the PRD dataset (1,000 activities, 200 achievements, 50 projects); run alone; writes `docs/verification/T24-perf-results.json` unless `WORKPULSE_PERF_OUT` is set |
| `pnpm test:ai:live` | Opt-in live smoke against the configured OpenAI-compatible endpoint (`tests/live/openai-smoke.test.ts`); skipped unless `WORKPULSE_AI_LIVE=1` and `.env.ai.local` is configured |
| `pnpm test:e2e:build` | Single production `next build`; set `WORKPULSE_E2E_SKIP_BUILD=1` afterwards to run multiple Playwright projects without rebuilding |
| `pnpm test:e2e` | Playwright `smoke` project on `playwright.config.ts` (default port `3100`) |
| `pnpm test:e2e:core` | Playwright `core` project: auth/profile, app shell UI, activity, projects, achievements, dashboard/timeline, and evidence upload/scan (`workpulse-t10-clamav`) |
| `pnpm test:e2e:assisted` | Playwright `assisted` project: AI consent/review, CV import onboarding, and S03 import review (`workpulse-t10-clamav` + `.env.local` + `SUPABASE_SECRET_KEY`) |
| `pnpm test:e2e:cv` | Playwright `cv` project: S13 CV builder, freshness review, and S14 preview/PDF export with `workpulse-t21-pdf` |
| `pnpm test:e2e:account` | Playwright `account` project: S12 account deletion, non-AI manual journey (`F02–F06`), and M5 pilot readiness journey (`workers/run.ts --once`) |
| `pnpm test:e2e:release` | Playwright `release` project: S01–S14 a11y with `workpulse-t21-pdf` (360/1440 px, light/dark, 200% text, ARIA snapshots), T27/T31 mobile bar, T30 motion/loading (`page.clock`), T32 landing/legal (`WORKPULSE_WRITE_SHOTS=1` / `T32_WRITE_SCREENSHOTS=1` opt-in for screenshot writes) |
| `pnpm test:e2e:auth-google` | T29 Google sign-in project via `playwright.google.config.ts` (default port `3101`, `WORKPULSE_AUTH_GOOGLE_ENABLED=true`, Google stubbed cleanly) |
| `pnpm ops:verify-docs` | Verifies release runbook and production checklist invariants (`tests/ops/verify-release-docs.ts`) |
| `pnpm ops:check` | One pass over `get_operational_health()` with the service role (`exit 0` ok, `2` alert, `1` error) |
| `pnpm worker:check` | Reports registered worker jobs and exits `0` |
| `pnpm worker:run` / `pnpm worker:once` | Starts the background Node worker daemon or runs one bounded sweep |
| `pnpm db:start` / `pnpm db:status` / `pnpm db:stop` | Manages the shared local Supabase stack (run only from main checkout) |
| `pnpm db:test` / `pnpm db:lint` / `pnpm db:types` | Runs `supabase test db` (pgTAP), `supabase db lint --level error`, and generates TS database types |
| `pnpm build` | Next.js production build |

Run the Playwright browser once per machine:

```powershell
pnpm exec playwright install chromium
```

## Web

```powershell
pnpm dev            # http://localhost:3000
pnpm build; pnpm start
```

`GET /api/health` returns `200` with `Cache-Control: no-store` and the fixed body

```json
{"status":"ok","service":"workpulse-web","version":"0.1.0"}
```

It is a liveness probe: it checks no dependency and exposes no configuration.

## Worker

```powershell
pnpm worker:check
```

Reports registered handlers and exits 0; this is a configuration check, not proof that
database or scanner dependencies are healthy. T10 adds a separate durable evidence worker:

```powershell
pnpm worker:run     # separate foreground process; stop with Ctrl+C
pnpm worker:once    # one bounded scan/cleanup/expiry sweep
```

The Node process uses built-in TypeScript stripping, loads `.env.local`, and runs
independently from web requests. PostgreSQL owns claims, 120-second leases, attempt tokens,
and retries. Configure the real ClamAV scanner with the server-only variables in `.env.example`.
Missing/unavailable scanning never marks a file ready; `fake-clean` is explicitly restricted
to development/tests and is not an integration substitute. See the
[T10 scanner runbook](docs/verification/T10-scanner-runbook.md) for pinned local setup,
real scanner checks, recovery, and the separate staging acceptance gate.

T13 adds the `ai-detect` handler to the same loop. PostgreSQL owns AI claims, 120-second
leases, attempt tokens and the three-attempt limit; consent, account state and the activity
revision are rechecked before text is released and before a result is stored. Provider
settings (OpenAI-compatible base URL, key, model, API style) live in `.env.ai.local` (see
`.env.example`); the default mode is `unavailable`, and
the worker prints only counts and error codes, never note text, provider output or keys.

T14 adds the `refine` job kind (one AI job per activity revision, across kinds), review
actions (answer, skip, dismiss, apply as a draft Achievement) and the owner-scoped status
route `GET /api/ai/activities/[id]/analysis`. Analysis is requested explicitly from the
activity page; apply never confirms an Achievement. E2E and integration tests drain the
worker with `WORKPULSE_AI_MODE=fake` set only on the child process (development/test only).

T15 adds CV import (`/onboarding/import`, `POST /api/imports`, `GET /api/imports/[id]`). The worker
gains an import pass (`import-scan-parse`, `import-cleanup`) and the `ai-import` handler: ClamAV
screening always runs before parsing; PDF/DOCX text is extracted in a `worker_threads` sandbox
(heap limit, no inherited environment, 30 s hard timeout) with `pdfjs-dist`; DOCX page counts come
from an isolated LibreOffice renderer (`WORKPULSE_DOCX_RENDERER_MODE`, default `unavailable`; see the
[T15 renderer runbook](docs/verification/T15-renderer-runbook.md)). Extraction only writes staging
rows (`import_batches`, `import_items`); raw files and text are purged within 24 hours of a terminal
state. See [decision 0021](docs/decisions/0021-t15-import-staging.md).

T16 adds the import commit backend: `update_import_item` persists each Create/Map/Skip choice and edit, `validate_import_batch` dry-runs the validation, and `commit_import_batch` commits every selected candidate in one atomic, idempotent transaction (foundation rows first, achievements as drafts unless explicitly confirmed, only the selected profile fields, onboarding completed through the commit for new users). Map only reuses the user's own records. See [decision 0022](docs/decisions/0022-t16-import-commit.md).

T17 adds the S03 review screen at `/imports/<id>/review` (reachable before onboarding): grouped candidates with source excerpts, Create/Map/Skip saved immediately, field edits saved per candidate, per-achievement confirmation, conflict recovery that keeps local input, onboarding inside the commit, and the stored commit result with *Open dashboard*. Returning users reach S02 from the empty dashboard and Settings. No migration. See [decision 0023](docs/decisions/0023-t17-import-review-ui.md).

T18 adds the master CV backend (no UI; `/cv` stays unavailable until T19): `cv_documents` (one per account), `cv_items` and structure-only `cv_exports`, with RLS select-own and no client write grants. Five RPCs (`ensure_cv_document`, `select_cv_source`, `remove_cv_item`, `reorder_cv_section`, `update_cv_layout`) guard every change with `expected_revision`; selecting a confirmed achievement also adds its project (else experience) parent; duplicates are rejected; deleting a source marks its item `source_deleted` and keeps the saved snapshot. Confirming an achievement does not add it to the CV. Domain rules and `buildCvOutline` live in `src/domain/cv/`, the service in `src/features/cv/`. See [decision 0024](docs/decisions/0024-t18-cv-schema-selection.md).

T19 turns `/cv` (S13) into the builder: pick records per section (a child achievement brings its parent and renders under it once), move items and sections with labelled up/down buttons, choose the CV language (labels and dates only; source text is never translated), and edit the title, summary, contact display values and per-item wording. Structural changes save immediately; text edits save together through one explicit Save (`save_cv_edits`: one transaction, one revision step, no write for a no-op) and never touch source snapshots or canonical records. A stale save keeps the typed text and asks *Keep mine* / *Use saved* per field. The preview shows only the saved CV (`buildCvPreviewModel`, reused by export later). Confirmed achievements link to `/cv?highlight=<id>` (*Add to CV*), which suggests the record without adding it. See [decision 0025](docs/decisions/0025-t19-cv-builder-overrides.md).

T20 adds CV freshness. Editing a selected record never writes the CV: the database computes each item's state (`fresh`, `changed`, `kept`, `deleted`, `unconfirmed`) and the profile's state from live source revisions and display snapshots (`get_cv_freshness`). In S13 a badge and a *Review change* panel compare the saved and current versions; the user chooses *Refresh from source* or *Keep saved wording* (bound to the reviewed revision), or, for an item with manual wording, *Keep my wording* (details refreshed, wording kept) or *Replace from source*. `resolve_cv_freshness` applies a batch in one transaction and one revision step and never clears wording except on Replace; *Refresh all items without manual wording* skips manual and unsaved wording. Deleting a selected source locks the CV first, marks the item `source_deleted` with its snapshot and wording kept, and bumps the CV revision in the same transaction. The dashboard shows two separate checks: CV items that need review and confirmed achievements not on the CV (`get_cv_review_summary`). Export blocking is T21. See [decision 0026](docs/decisions/0026-t20-cv-freshness-deletion.md).

T21 adds the CV export backend (no UI; S14 is T22).
- **Request.** `request_cv_export` locks the CV and every selected source in the canonical order, checks readiness (a name, at least one experience/project/education/achievement, no changed, deleted or unconfirmed item, no changed profile; *kept* items pass) and, in the same transaction, stores an immutable `cv-export.v1` snapshot of the saved CV and queues the job. It is idempotent per key and revision, with at most one active export per CV.
- **Worker.** The worker's `cv-export` pass claims with a 120-second lease and an attempt token. It reads only the snapshot, renders the `single_column_v1` HTML print template through an isolated Gotenberg Chromium container (`WORKPULSE_PDF_RENDERER_MODE`, default `unavailable`; see the [PDF renderer runbook](docs/verification/T21-pdf-renderer-runbook.md)), and checks `%PDF-`, ≤ 10 MiB, 1–20 pages and the searchable name in the parser thread. It then uploads to `<user>/export/<attempt token>` and completes by compare-and-set.
- **Failure and retry.** A failure never touches the CV; `retry_cv_export` re-queues the same snapshot, for at most three attempts.
- **Download and expiry.** A finished PDF can be downloaded for 24 hours through a signed URL of at most five minutes; then `export-cleanup` deletes the object, and a new request revalidates.

See [decision 0027](docs/decisions/0027-t21-cv-export-backend.md).

T22 adds S14 `/cv/preview`, opened from S13 through *Preview and export*. The link is disabled while wording is unsaved.
- **Saved revision only.** The page reads the saved CV and never creates one or starts an export by itself. It shows *Saved revision N*, the blockers with links to the place in S13 where each is fixed, and one explicit action. *Export PDF* sends the shown revision with a new idempotency key per click; a CV saved elsewhere meanwhile gives *Reload*, not an export.
- **Status.** `GET /api/cv/exports/[id]` serves the owner's safe columns with `no-store`; any other id gets the same 404. The page polls it with a staged delay (1–30 s) and announces the status in a live region.
- **Actions.** *Retry* is offered only for a retriable failure of the revision that is saved now; otherwise the page offers *Regenerate*, a new request that is validated again.
- **PDF pages.** Once a PDF exists, its real pages are drawn with pdf.js in the browser from a short-lived inline URL, with page navigation. *Download PDF* issues a 300-second attachment URL named `WorkPulse-CV-<date>.pdf` at the moment of the click.
- **Print template.** Long unbroken words wrap instead of shrinking the page. An entry taller than one page may break between its children, so no page is left blank before it.

See [decision 0028](docs/decisions/0028-t22-saved-preview-pdf-qa.md).

T23 adds account deletion in S12 and three retention rules.
- **Start.** *Delete account* asks for the current password (checked on a throwaway Auth client with the email of the session) and the account email. `begin_account_deletion` is service-role only; it marks the profile `deleting` and creates a receipt in one transaction, then the account is banned, every session is revoked and the browser leaves the workspace. There is no grace period and no undo.
- **Write guard.** A trigger on every user-owned table rejects the writes of a user request for a `deleting` account (`42501`, `ACCOUNT_DELETING`). Service-role requests, the worker and the purge are not affected.
- **Purge.** The worker's `account-deletion` pass queues every known object key and every object under the user prefix, deletes the rows in a fixed order in one transaction (the profile stays as a tombstone), deletes the Auth user, and completes the receipt only when the prefix is empty and no cleanup job is open. `get_account_deletion_backlog` reports pending and overdue (more than 24 hours) deletions.
- **Retention.** A review batch idle for 30 days is cancelled and purged; an export snapshot is emptied when the PDF expires or 24 hours after a failure; *Retry* is refused when the CV changed, is blocked, or the snapshot is gone.
- **Not proven locally.** The 30-day backup window is a policy until it is checked on the hosted project; see the [retention runbook](docs/verification/T23-retention-runbook.md).

See [decision 0029](docs/decisions/0029-t23-account-deletion-retention.md).

T24 adds product events for the pilot measures and measures the PRD performance targets. There is no UI change.
- **Events.** `AFTER` triggers on the canonical tables write one row to `internal.product_events` per saved activity, created career record, confirmed achievement, committed import and finished export, in the same transaction as the change. Properties are allowlisted enums and bounded integers: no text, record id, file name or email. No API role can read the table.
- **Pilot cohort.** The operator enrolls consenting accounts with `set_pilot_participant` and reads `get_pilot_metrics(now())`; both are service-role only. Targets are pilot hypotheses. See the [pilot metrics runbook](docs/verification/T24-pilot-metrics-runbook.md).
- **Performance.** `pnpm test:perf` seeds two accounts with the PRD dataset and measures the services the pages call. Across four local runs, every p95 stayed between 78 and 206 ms (targets: 2 s for reads, 1 s for saves). This is one development machine, not the hosted service.

Run the perf suite with the local stack up and nothing else running in the checkout, with `SUPABASE_SECRET_KEY` and the `.env.local` values in the process env:

```powershell
pnpm test:perf
```

See [decision 0030](docs/decisions/0030-t24-instrumentation-performance.md).

T25 is the release check for v0.1. It adds verification and operator tooling, not features.
- **Release guards.** A pgTAP suite reads the catalog and fails on a `public` table without RLS or the account write guard, any `anon` privilege, an API grant on `internal`, a security definer function without `search_path`, or a public bucket. `test:integration:release` covers every owner table and every RPC that takes a record id, read from the same catalog.
- **Accessibility.** `test:e2e:release` checks every screen at 360 and 1440 px in both themes, 200% text, a keyboard-only journey, and locked accessibility trees. Two dark-theme tokens were fixed for contrast, and S12 now says that WorkPulse records which actions happen, without their content.
- **Operations.** `get_operational_health()` (service role only) counts overdue deletions, cleanup and purge backlogs, stuck uploads, failed jobs and expired leases. Run `pnpm ops:check` from the worker host every 5 minutes and alert on a non-zero exit. Thresholds come from the `WORKPULSE_ALERT_*` variables in `.env.example`.
- **Staging verified, not production yet.** Staging passed on 16-20 October 2026, including a daily `pg_dump` backup that keeps copies under 30 days ([backup runbook](docs/verification/T25-backup-runbook.md)). Hosted p95, the production backup plan and a real screen reader check are still open. The [release runbook](docs/verification/T25-release-runbook.md) covers deploy, worker, health, rollback as a forward fix, restore and privacy incidents; the [release checklist](docs/verification/T25-release-checklist.md) lists the ten production blockers. `supabase db push` alone is not a deploy: the Auth email templates and the Site URL live only in `supabase/config.toml` and are set separately (runbook §3).

See [decision 0031](docs/decisions/0031-t25-release-handoff.md), [decision 0034](docs/decisions/0034-t25-staging-closeout.md) and the [release handoff](docs/verification/T25-release-handoff.md).

## Local database (Supabase)

Docker Desktop must be running.

```powershell
pnpm db:start    # docker pull + local Supabase stack
pnpm db:status   # URLs and local development keys (terminal only)
pnpm db:stop     # stops containers; data volumes are kept
```

`db:stop` never passes `--no-backup`, so local data survives a stop. Local development
uses this CLI stack exclusively: no hosted project, no production credential, and no
production login fixture.

Migrations (`supabase/migrations/`), the local-only seed (`supabase/seed.sql`), and
pgTAP tests (`supabase/tests/database/`) are part of T02. Database quality checks use
the pinned Supabase CLI and target only the local stack:

```powershell
$env:SUPABASE_TELEMETRY_DISABLED = "1"
pnpm db:start
pnpm db:reset    # rebuilds local Postgres from migrations, then applies seed.sql
pnpm db:test     # runs pgTAP via supabase test db
pnpm db:lint     # checks local database at error severity
pnpm db:status
pnpm db:stop     # stops containers without deleting volumes
```

`pnpm db:reset` is destructive to local database contents. It is intentionally not
configured to target a linked/hosted project. `supabase/config.toml` pins the local
stack definition and loads the seed after migrations.

Every git worktree shares this one local stack. Run `pnpm db:start` and `pnpm db:stop`
only from the main checkout: the service versions (storage among them) are pinned in
`supabase/.temp/`, which is git-ignored and exists only there. Started from a worktree,
the CLI falls back to older images; storage then fails every file upload with Postgres
error `42P10` because the shared schema was migrated by the newer version. To check,
`docker ps --format "{{.Names}} {{.Image}}"` must list `storage-api:v1.80.2`. If it
does not, run `pnpm db:stop` and then `pnpm db:start` from the main checkout. Data is
kept; never use `db:reset` for this.

### Local authentication and profile

T03 and T05 use the same local Supabase stack. After `pnpm db:start`, copy the local API
URL and publishable key reported by `pnpm db:status` into `.env.local` as
`NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`. Also set
`SUPABASE_URL` to the local API URL and `SUPABASE_SECRET_KEY` to the local secret key
reported by `pnpm db:status`. The secret key stays in `.env.local` and must never use a
`NEXT_PUBLIC_` name. Keep `WORKPULSE_SITE_URL=http://127.0.0.1:3000`; confirmation and
recovery redirects use this trusted origin. Apply pending migrations incrementally with
`pnpm exec supabase migration up --local`, then start the app with `pnpm dev`.

The T05 Storage integration check is `pnpm test:integration tests/integration/private-storage.test.ts`. It uses temporary
local accounts and an object, then removes them in cleanup. It verifies owner-authorized
attachment downloads, short URL expiry, private bucket behavior, denied user-token signing
and upload, and that user-token delete attempts leave the stored object unchanged.

The T06 Activity integration check is `pnpm test:integration tests/integration/activity-persistence.test.ts`. It uses two temporary
authenticated accounts and local PostgreSQL to verify exact raw-text persistence, Chat create,
idempotent replay, revision conflicts, owner isolation, context lifecycle, and 30-row keyset
pagination. Both integration scripts read the local Supabase URL and keys from the process
environment or `.env.local`; they remove their temporary accounts during cleanup. The Activity
test uses `SUPABASE_SECRET_KEY` only for fixture setup/cleanup; assertions use authenticated
user clients. Keep that key server/test-only and out of browser configuration and source control.

The T08 Project integration and browser checks use the same local stack and temporary authenticated
fixtures. Project mutations use the authenticated session and Project RPCs; direct client Project
INSERT is intentionally revoked. The Project workflow supports standalone or Experience-linked
Projects, three statuses, partial dates, revision conflicts, Activity context propagation, safe
relink/detach, dependency-aware deletion, and paginated candidate loading. The Docker-dependent
active and disposable checks are recorded in
[`docs/verification/T08-projects-context.md`](docs/verification/T08-projects-context.md).

The T10/T11 Evidence checks use the same local stack plus a local ClamAV container described in the
[T10 scanner runbook](docs/verification/T10-scanner-runbook.md). Evidence stays in private buckets,
downloads use owner-authorized signed URLs of at most five minutes, and a file becomes `ready` only
after real screening. The T10/T11 evidence integration suite (reservation, scanner pipeline, collection list, move, parent-delete
counts) runs with
`pnpm test:integration tests/integration/evidence.test.ts`.
Results are recorded in
[`docs/verification/T11-evidence-ui-lifecycle.md`](docs/verification/T11-evidence-ui-lifecycle.md).

Local signup and recovery emails are captured by Supabase's Mailpit at
`http://127.0.0.1:54324`. The auth, profile, and application-frame browser suites
use the same local services through `pnpm test:e2e:core`. The configured templates are
for local verification only. Production email delivery still needs a configured SMTP
provider and an allowlisted hosted redirect origin.

Google sign-in (T29) is configured in `supabase/config.toml` under `[auth.external.google]`,
with the client ID and secret read from `SUPABASE_AUTH_EXTERNAL_GOOGLE_CLIENT_ID` and
`SUPABASE_AUTH_EXTERNAL_GOOGLE_SECRET`. Local tests need neither: the stack starts with them
unset and the browser suite never loads Google. The web button appears only with
`WORKPULSE_AUTH_GOOGLE_ENABLED=true`. When restarting the shared stack from a fresh git
worktree, copy `supabase/.temp/{storage,postgres,gotrue,rest}-version` and
`storage-migration` from the main checkout first, or the older default Storage image fails
every upload with `42P10`. Hosted setup is in
[`docs/verification/T29-google-oauth-runbook.md`](docs/verification/T29-google-oauth-runbook.md).

The active Auth service must report `mailer_autoconfirm=false` for signup confirmation
to be tested. If `supabase/config.toml` changed after the stack was started, run
`pnpm db:stop` and `pnpm db:start` to reload its local Auth settings; this preserves
the database volume. Avoid `pnpm db:reset` unless you intend to reset local database
contents.

## Conventions

- TypeScript strict, no floating dependency versions (`save-exact=true`), one lockfile.
- Server-side validation and ownership rules live in the server layer and the database,
  never in the browser.
- Keep `src/domain/` free of UI and adapter code; adapters (`AuthAdapter`,
  `StorageAdapter`, `AIProvider`, `DocumentParser`, `MalwareScanner`, `PdfRenderer`) are
  added when a task first needs them.
- Decision records live in `docs/decisions/`, acceptance evidence in
  `docs/verification/`.
- Do not commit secrets, `.env.local`, database dumps or generated caches.
