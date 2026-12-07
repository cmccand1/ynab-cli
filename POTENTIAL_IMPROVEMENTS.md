# Potential improvements

Open items for this CLI as a tool for coding agents and scripts. Nothing here is committed work.

The 2026-10-03 review list is done: every write takes `--dry-run` (with tests proving the preview equals what is sent), every command has examples in `--help`, errors carry a `hint` and distinct exit codes, every list takes `--fields` and `--limit` (and `--active` where rows can be deleted, closed or hidden), JSON options read `@file` and stdin, MCP has a tool per command (including `batch_create_transactions`), flags use one spelling per concept and accept names, updates can clear values and unapprove, `ynab api` is raw, months accept `current` everywhere, `bun run dev` works, and `CLAUDE.md` describes the code as it is. `transactions split --force` creates the replacement before deleting the original. `src/conventions.test.ts` keeps all of it in place.

## Unverified

### Interest rates may be converted as money

`convertMilliunitsToAmounts` divides the values in `debt_interest_rates` by 1000 along with the money fields (`isDebtAmountMapField` in `src/lib/utils.ts`). Not confirmed against unconverted API output; check with a debt account (`ynab api GET /plans/{plan_id}/accounts` prints the raw values) before changing.

### Delta requests return a different set of rows

With `--last-knowledge`, YNAB returns rows the plain lists omit. Observed: `transactions list` returned 8 extra rows, all with `matched_transaction_id` set; `payees list` returned 1,363 rows against 1,121; `scheduled list` returned 59 against 44 (likely deleted items, not checked). The `--last-knowledge` help says a delta includes deleted rows; if the matched-transaction rows have another cause, document it there.

## Ideas

### Bound `transactions list` by default

`transactions list` with no date filter returns the whole history of the budget. `--limit` caps the output but not the download. A default window (for example the last 90 days unless `--since` or `--all-dates` is given) would be safer, at the cost of a behaviour change.

### `money_movements` amounts in other units

Money movements carry `amount_currency` (already in currency units) next to `amount` (milliunits, converted). The output therefore holds the same value twice; consider dropping `amount_currency` and `amount_formatted` from the output, or documenting them.
