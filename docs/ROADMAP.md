# Finance Dashboard — product roadmap (toward a public GitHub project)

Working name: TBD (avoid "GnuCash" in the product name; GnuCash is a trademark —
describe as "a dashboard / companion for GnuCash books and other ledgers").
License suggestion: MIT or AGPL-3.0 (decide before first public commit; AGPL if
hosted-service forks should stay open, MIT for max adoption).

Current state: local-first dashboard (this repo) with GnuCash XML + CSV import,
posting with backup/undo, and CSV/JSON/GnuCash-XML export.

## 1. Setup flow — pick up the transaction file locally / from cloud
Goal: a new user goes from zero to their own dashboard in <10 minutes, no
manual Cloudflare wrangling.

- **Local-first mode (default):** single static HTML/JS app; user picks a file via
  File System Access API (`showOpenFilePicker`) or drag-and-drop; file parsed
  entirely in-browser (gzip + XML for .gnucash), never uploaded. Handle persisted
  (IndexedDB) so reopening re-reads the same file with one permission click.
  Works offline, zero hosting, zero accounts — the privacy story.
- **Cloud mode (optional):** connect Google Drive / OneDrive / Dropbox via OAuth
  (drive.file scope — only files the user picks), pick the book, app reads/writes
  that one file. Token in the user's own browser / their own Worker, never a
  shared backend. Self-host guide: one-click "Deploy to Cloudflare" button with
  the Worker + KV + auth (token/TOTP) preconfigured.
- **Setup wizard:** 1) choose source (local file / Drive / demo data) 2) confirm
  detected format + account tree preview 3) pick base currency + locale 4) optional
  bills/scheduled detection review 5) done — dashboard. Persist config locally;
  export/import config JSON for moving devices.
- **Sample data button** on first run (the demo dataset) so people can explore
  before trusting it with a real file.

## 2. Posting
Principle: posting works entirely in the app, with no external service in the write path.

- **Phase A:** optional "review queue" mode (proposals reviewed before posting).
- **Phase B (core):** posting in-app. Entry form (with description
  suggestions from the From account) writes a balanced transaction straight to
  the chosen file: local mode via File System Access writable stream; cloud mode
  via Drive API update. Invariants: backup copy before every write
  (`<file>.backup-<timestamp>` beside the original / Drive revision), version +
  md5 conflict check (abort + reload if the file changed since load),
  idempotency key per entry, audit log view, undo last entry.
- **Phase C:** edit/delete/reconcile directly in the register with the same
  invariants; multi-split editor; scheduled-transaction creation.
- **Companion mobile:** same write path via SAF;
  approve-to-post from phone for queue mode.
- Optional integrations (chat import, receipt OCR categorization, anomaly flags) ship
  as opt-in plugins that only *propose*; posting always works without them.

## 3. Other finance software / CSV import
Evaluate by user base and format openness; build importers behind one internal
ledger model (accounts, commodities, transactions, splits, prices, scheduled).

| Source | Format | Priority | Notes |
|---|---|---|---|
| GnuCash | .gnucash (gzipped XML), SQLite backend | P0 (done XML) | also .xac backups |
| CSV (generic) | bank/card exports | P0 | column-mapping wizard, date/amount/sign detection, dedupe by date+amount+description hash, saved mappings per bank |
| OFX/QFX | bank downloads | P1 | well-specified; many banks |
| QIF | Quicken legacy | P1 | simple, lossy |
| hledger / Ledger / Beancount | plain-text journals | P1 | beloved by CLI users; parse + preserve |
| Money Manager EX / Firefly III | SQLite / API+CSV | P2 | Firefly has REST API |
| Actual Budget | SQLite / API | P2 | growing; local-first ethos matches |
| YNAB / Monarch | CSV export only | P2 | import via CSV mapper presets |
| Microsoft Money / Quicken | QIF/OFX export | P3 | via above |
| MT940 / CAMT.053 | EU bank statements | P3 | if EU demand |
| Broker statements | CSV/PDF | P3 | per-broker presets; PDF = OCR plugin territory |

Import UX: preview with duplicate detection, account mapping (create/map/skip),
category rules learned from history, dry-run diff, then commit with backup.

## 4. Export
- **CSV:** transactions (flat, one row per split + one row per transaction modes),
  account balances, monthly summary; respect current filters/period.
- **GnuCash XML:** full round-trip export so users can always leave; verified by
  re-import diff in tests.
- **Plain-text:** hledger/Beancount journal export.
- **OFX/QIF:** for feeding other tools.
- **JSON:** full internal model (backup/portability).
- **PDF/print:** monthly report, register print view.
- Rule: every import format we claim, we also export or document the loss.

## 5. GitHub publishing plan
1. **Scrub & split:** new repo from scratch (no private history); genericize names,
   remove personal bills/accounts/notes; demo dataset + fixtures only. Secret-scan
   (gitleaks) + personal-data grep in CI.
2. **Structure:** `app/` (static dashboard), `worker/` (optional self-host),
   `importers/`, `demo/`, `docs/` (setup, self-host, import/export matrix,
   security model), `examples/` (sample .gnucash + CSVs).
3. **Quality gates:** unit tests for parsers/writers with round-trip fixtures,
   Playwright smoke test on demo data, CI on PRs.
4. **Release:** README with demo link + screenshots/GIF, one-click deploy button,
   tagged releases, CHANGELOG, CONTRIBUTING, issue templates, security policy
   (financial data = sensitive; no telemetry by default, ever).
5. **Announce:** r/gnucash, r/selfhosted, Hacker News Show HN once local-first
   mode + CSV import + posting land; demo subdomain as the front door.

## Milestones
- M1: local-first read-only (file picker, GnuCash XML + CSV import, demo data)
- M2: posting local + backup/conflict/undo; export CSV/GnuCash/JSON
- M3: cloud (Drive) source + self-host Worker template; OFX/QIF + plain-text
- M4: public launch (repo, docs, announce); Companion app alignment
