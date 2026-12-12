# Potential improvements

Open items for this CLI as a tool for coding agents and scripts. Nothing here is committed work.

The 2026-10-03 review list is done: every write takes `--dry-run` (with tests proving the preview equals what is sent), every command has examples in `--help`, errors carry a `hint` and distinct exit codes, every list takes `--fields` and `--limit` (and `--active` where rows can be deleted, closed or hidden), JSON options read `@file` and stdin, MCP has a tool per command (including `batch_create_transactions`), flags use one spelling per concept and accept names, updates can clear values and unapprove, `ynab api` is raw, months accept `current` everywhere, `bun run dev` works, and `CLAUDE.md` describes the code as it is. `transactions split --force` creates the replacement before deleting the original. `src/conventions.test.ts` keeps all of it in place.

## Unverified

### Interest rates may be converted as money

`convertMilliunitsToAmounts` divides the values in `debt_interest_rates` by 1000 along with the money fields (`isDebtAmountMapField` in `src/lib/utils.ts`). Not confirmed against unconverted API output; check with a debt account (`ynab api GET /plans/{plan_id}/accounts` prints the raw values) before changing.

### Delta requests return a different set of rows

With `--last-knowledge`, YNAB returns rows the plain lists omit. Observed: `transactions list` returned 8 extra rows, all with `matched_transaction_id` set; `payees list` returned 1,363 rows against 1,121; `scheduled list` returned 59 against 44 (likely deleted items, not checked). The `--last-knowledge` help says a delta includes deleted rows; if the matched-transaction rows have another cause, document it there.

### What YNAB does with a change to a split transaction

The SDK says YNAB ignores a new date or amount on a split transaction, and that its category "cannot be changed". `transactions update` prints what YNAB returned, so an ignored change shows as unchanged values. `transactions batch-update` reports `updated` and `transaction_ids` from YNAB's answer; if YNAB lists the ID of a split whose change it ignored, that count overstates. To settle it: change only the amount of a split with `ynab transactions batch-update` on a real budget and compare. If the ID comes back, compare the returned rows with what was sent and fail with 502 on a mismatch.

### Scheduled transactions: three things the stand-in API cannot show

- **A payee given by name.** `scheduled create` and `scheduled update` send `--payee-name` as `payee_id: null` with `payee_name`, which is what the SDK documents, and both fail with 502 if the answer does not carry that payee. Whether YNAB honours it on these endpoints has not been seen. `--payee <name>` sends the ID of an existing payee and is known to work.
- **An overdue schedule.** `scheduled update` and the date reset inside `scheduled delete` send the schedule's `date_next` back. If YNAB ever reports a `date_next` before today, and refuses a past date on PUT, both fail (the delete says that the reset was refused and nothing changed). Check with a repeating schedule that is overdue.
- **`date_first` after an update.** The delete workaround rests on a PUT moving `date_first` to the date sent. If that is right, every `scheduled update` of a schedule that has already run moves its first date too, and the update help ("the rest is kept") should say so. Check with `ynab scheduled view <id>` before and after `ynab scheduled update <id> --memo x`.

## Ideas

### Bound `transactions list` by default

`transactions list` with no date filter returns the whole history of the budget. `--limit` caps the output but not the download. A default window (for example the last 90 days unless `--since` or `--all-dates` is given) would be safer, at the cost of a behaviour change.

### `money_movements` amounts in other units

Money movements carry `amount_currency` (already in currency units) next to `amount` (milliunits, converted). The output therefore holds the same value twice; consider dropping `amount_currency` and `amount_formatted` from the output, or documenting them.
