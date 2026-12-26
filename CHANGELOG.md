# Changelog

## 0.1.0
- Bill scheduler weekend shift: effective due date moves to next business
  day (Monday) with nominal → adjusted shown; default on for new bills,
  inferred for credit-card/tuition/loan bills
- Reports card: Top income/expenses by category or payee (description),
  period presets + specific month/year + custom month range synced to
  Overview, base-currency totals/counts/shares, click payee to filter
  transactions in-period or category to open its register
- First setup starts empty: create/import a book, or explicitly load sample data (no fictional data by default)
- Add account button (Accounts panel + Settings menu): name/path, parent
  selector, account type, required currency selector, optional opening
  balance/date posted against Equity:Opening Balances (credit-normal sign,
  FX-checked); missing parents auto-created as placeholders, existing
  placeholders activated, duplicates rejected case-insensitively; save-back /
  unsaved-changes banner like other edits
- Fix: Create-new-book (and bill-form) handlers were nested inside the theme
  change handler and never registered; wizard now opens, picker cancel keeps
  the wizard with a toast, no-picker/picker-failure falls back to CSV download,
  plus explicit “Download CSV instead” button
- Local-first dashboard: GnuCash XML + CSV import with column mapper, explicit sample data
- Account register, search, monthly chart, scheduled list
- Posting with backup, audit log, undo
- Export CSV / JSON / GnuCash XML (round-trip tested)
- Settings menu for setup/import, export, theme, base currency/FX, reset, and
  about/privacy; setup disappears after successful import with a small toast
- CSV import target account selector (existing accounts or create new path);
  imports append to an opened book with dedupe, errors keep setup visible
- Bill scheduler CRUD + upcoming/overdue + mark-paid posting; bills persist
  in the book file. New-book wizard creates a Ledgerboard CSV at a
  user-chosen location; auto save-back to the opened/imported CSV (or
  JSON/GnuCash) file with backup + changed-on-disk conflict check.
  Lossless Ledgerboard CSV format (comment-meta + split rows).
- Multicurrency: base-currency setting, account/transaction currencies,
  Frankfurter ECB FX auto-fetch (codes only) with cache/offline fallback and
  manual overrides, converted totals/KPIs/register, CSV import currency

- Browser save guidance: Chrome/Edge can auto-save back to a chosen file; Firefox/Safari download the book CSV and require manual export/overwrite, with an unsaved-changes banner and close/reload warning.
