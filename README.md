# Ledgerboard

A local-first finance dashboard / companion for GnuCash books and other ledgers.
Your file is parsed **entirely in your browser** — no upload, no account, no
telemetry.

> Working name. Not affiliated with the GnuCash project.

## Try it

Live demo: https://finances-demo.centavodev.bid — starts empty; create/import a book, or explicitly load sample data.

```bash
npm run serve        # http://localhost:8080
npm test             # parser / exporter / posting tests
```

Open the page and you get an empty setup screen — no fictional data is loaded. Create a new book, import your file, or explicitly choose **Load sample data…** to explore. Use **⚙ Settings → Setup /
import** or drag & drop your own file. After a successful import the setup
card disappears; setup, export, theme, base currency/FX, reset, and
about/privacy all live in the Settings menu:

- **`.gnucash`** — gzipped or plain XML book (read accounts, transactions,
  splits, scheduled transactions)
- **`.csv`** — bank/card export, with a column-mapping step (date, description,
  amount or debit/credit, account, category), sign flip, duplicate detection
- **`.json`** — Ledgerboard's own portable model

## Features (M1)

- Account tree with subtotal balances; click an account for its register with
  running balance; transaction search; monthly income/expense chart; KPIs
- **Reports**: Top income/expenses grouped **by category or by payee**
  (transaction description), with period presets, specific month/year, and
  custom month range synced to the Overview chart/KPIs; totals, counts, and
  shares in the selected base currency. Click a payee to filter transactions
  to that payee in the period, or a category to open its register
- **Add account** (Accounts panel or ⚙ Settings): name/path, parent, type,
  required currency selector, optional opening balance (posted against
  Equity:Opening Balances); missing parents are created, duplicates rejected,
  and the change saves back / flags unsaved like any other edit
- **Bill scheduler**: add/edit/delete bills (amount, pay-from account, category,
  due day, frequency, next due date, autopay flag, note), upcoming/overdue
  list, and **Mark paid** posts the transaction and advances the due date.
  Optional weekend shift moves the effective due date to the next business
  day (Monday), showing nominal → adjusted; it defaults on for new bills
  and is inferred for credit-card/tuition/loan bills. Bills persist inside
  the book file.
- **Create new book**: wizard (name, base currency, accounts) creates a new
  Ledgerboard CSV file where you choose (`showSaveFilePicker`; download
  fallback). **Auto-save**: when a file was opened/created via the picker in
  a Chromium browser, posts, imports, and bill changes write straight back
  to that same file — with a backup of an imported bank CSV before its first
  conversion, and a changed-on-disk conflict check before overwriting.
  The Ledgerboard CSV is still a plain split-rows CSV for spreadsheets;
  `# ledgerboard-*:` comment lines carry accounts/bills/audit so re-import
  is lossless.
- **Posting**: balanced two-split entry form with description
  suggestions, backup download before every post, audit log, undo last entry,
  idempotency keys. In Chromium, files opened via the picker can be saved
  back in place; otherwise export to persist.
- **Export**: CSV (one row per split), JSON (full model), GnuCash XML
  (round-trip tested)
- **Multicurrency**: per-account and per-transaction currencies, base-currency
  setting in ⚙ Settings, converted account totals/KPIs/chart/register with
  native amounts alongside. Daily ECB reference rates auto-fetch from
  [Frankfurter](https://api.frankfurter.dev) (free, no key; the request sends
  only currency codes), cached in-browser for offline use, with manual rate
  overrides. Turn auto-fetch off to stay fully offline.

## Roadmap

- M2: multi-split editor, edit/delete/reconcile in register, conflict
  detection (version/hash) before save-back, OFX/QIF import
- M3: optional cloud source (Google Drive, `drive.file` scope — only the file
  you pick), self-host template (static + optional Worker auth), plain-text
  journals (hledger/Beancount) import/export
- M4: public launch, screenshots, one-click deploy

Import/export matrix and design notes: [docs/ROADMAP.md](docs/ROADMAP.md).

## Privacy & security model

- Local-first by default: files never leave the device.
- No telemetry, ever. No third-party scripts or CDNs. The only optional
  network call is the FX rate fetch (currency codes only), and it can be
  disabled in Settings.
- Writes are explicit: backup first, balanced-split validation, audit log,
  undo.
- See [SECURITY.md](SECURITY.md).

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md). Sample data lives in `examples/`
(fictional). Please never commit real financial data, credentials, or tokens —
CI greps for common leaks.

## License

MIT — see [LICENSE](LICENSE).

- Browser save guidance: Chrome/Edge can auto-save back to a chosen file; Firefox/Safari download the book CSV and require manual export/overwrite, with an unsaved-changes banner and close/reload warning.
