# YNAB CLI

[![npm version](https://img.shields.io/npm/v/@stephendolan/ynab-cli.svg)](https://www.npmjs.com/package/@stephendolan/ynab-cli)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](https://opensource.org/licenses/MIT)

A command-line interface and MCP server for [YNAB](https://www.ynab.com), built for LLM agents and scripts. Every command prints JSON, takes all of its input from flags, arguments or stdin, and follows the same conventions.

## Installation

Requires [Bun](https://bun.sh).

```bash
bun install -g @stephendolan/ynab-cli

# Or run without installing
bunx @stephendolan/ynab-cli budgets list
```

<details>
<summary>Linux: requires libsecret for keychain storage</summary>

```bash
sudo apt-get install libsecret-1-dev  # Ubuntu/Debian
sudo dnf install libsecret-devel      # Fedora/RHEL
sudo pacman -S libsecret              # Arch
```

Without libsecret, use the `YNAB_API_KEY` environment variable instead.
</details>

## Authentication

Create a personal access token in YNAB (Account Settings, Developer Settings), then either store it in the OS keychain or put it in the environment:

```bash
ynab auth login --token <token>     # or: echo "$TOKEN" | ynab auth login
ynab auth status                    # {"authenticated": true, "credential": "keychain", "user": {...}}
ynab auth logout

export YNAB_API_KEY=<token>         # used when no token is in the keychain
```

Pick the budget once, or per command:

```bash
ynab budgets list --fields id,name
ynab budgets set-default "Household"        # ID or name
ynab accounts list --budget "Side Business" # overrides the default
```

The budget is taken from `--budget`, then from `ynab budgets set-default`, then from `YNAB_BUDGET_ID`.

## Conventions

These hold for every command. `ynab --help` prints the same list, and each command's `--help` ends with examples.

| | |
| --- | --- |
| **Output** | One JSON document on stdout. `--compact` (`-c`) prints it on one line. |
| **Errors** | One JSON document on stderr, nothing on stdout: `{"error": {"name", "detail", "statusCode", "hint"}}`. `hint` says what to run or change. |
| **Exit codes** | `0` ok, `1` unexpected error, `2` invalid usage or input, `3` not authenticated, `4` not found, `5` conflict or failed check, `6` rate limited. |
| **Amounts** | Currency units in and out (`12.34`), negative for an outflow. Never YNAB's milliunits, except in `ynab api` and inside `--dry-run` request bodies, which show exactly what goes over the wire. |
| **Dates** | `YYYY-MM-DD`, checked strictly. Months are `YYYY-MM` or `current`. |
| **Names** | Budgets, accounts, categories, category groups and payees are given by ID or by exact name: `--account Checking`, `--category "Dining Out"`. An ambiguous name is an error that lists the IDs. |
| **Lists** | A JSON array. `--fields id,name` keeps only those fields, `--limit 20` caps the rows, `--active` leaves out deleted, closed and hidden rows. With `--last-knowledge <n>` (a delta request) the result is `{"<rows>": [...], "server_knowledge": n}`. |
| **Writes** | Return what was written. Every write takes `--dry-run`, which returns the exact requests it would send and writes nothing. Deletes need `--yes`. Nothing prompts. |
| **Clearing** | On an update, an empty string clears a value: `--memo ""`, `--category ""`, `--flag-color ""`. |
| **JSON input** | Options that take JSON (`--transactions`, `--splits`, `--data`) accept inline JSON, `@file.json`, or `-` for stdin. |

A dry run looks like this, and the real run sends exactly these requests:

```bash
$ ynab transactions create --account Checking --amount -21.40 --payee-name "Corner Cafe" --dry-run
{
  "dry_run": true,
  "requests": [
    {
      "method": "POST",
      "path": "/plans/<budget-id>/transactions",
      "body": { "transaction": { "account_id": "<account-id>", "date": "2026-12-07", "amount": -21400, "payee_name": "Corner Cafe" } }
    }
  ]
}
```

## Common tasks

```bash
# What needs attention
ynab transactions list --type unapproved --fields id,date,amount,payee_name,category_name
ynab transactions summary --month current --top 10

# Categorize and approve
ynab transactions update <id> --category "Dining Out" --approved
ynab transactions approve --account Checking --since 2026-12-01 --dry-run
ynab transactions approve --account Checking --since 2026-12-01

# Find things
ynab transactions search --payee-name coffee --since 2026-01-01 --limit 20
ynab transactions list --category Groceries --month 2026-11 --max-amount -100

# Add and change
ynab transactions create --account Checking --amount -21.40 --payee-name "Corner Cafe" --category "Dining Out"
ynab transactions split <id> --splits '[{"amount": -60, "category_id": "<id>"}, {"amount": -40, "category_id": "<id>"}]'
cat new.json | ynab transactions batch-create --transactions -
ynab transactions delete <id> --yes

# Budget
ynab categories list --active --flat --fields id,name,budgeted,activity,balance
ynab categories budget Groceries --month current --amount 600
ynab categories update "Car Insurance" --goal-target 900 --goal-frequency yearly --goal-target-date 2027-03-01
ynab months view current --fields month,income,budgeted,activity,to_be_budgeted

# Accounts
ynab accounts reconcile Checking --balance 1144.79 --dry-run
ynab accounts create --name "Emergency Fund" --type savings --balance 0

# Recurring
ynab scheduled create --account Checking --date 2027-01-01 --amount -1200 --frequency monthly --payee Landlord --category Rent
```

`--import-id` makes a create safe to retry: YNAB rejects a second transaction with the same import ID on the same account. Don't use it on a bank-linked account: YNAB never merges the feed's copy of a transaction into one that has an import ID, so the transaction would appear twice. `transactions create` and `transactions batch-create` refuse an import ID on a linked account unless you pass `--allow-linked-import-id`.

## Command reference

Generated from the code (`bun run docs`). Run any command with `--help` for its options and examples.

<!-- commands:start (generated by "bun run docs"; do not edit) -->
<!-- commands:end -->

## MCP server

```bash
ynab mcp
```

runs the same operations as a Model Context Protocol server over stdio. Each tool in the table above takes the same inputs as its command (flag and argument names in camelCase: `--last-knowledge` is `lastKnowledge`), validates them the same way, and returns the same JSON; errors use the same `{"error": {...}}` object. Tools carry read-only and destructive hints so a host can ask for approval where it matters, which is why there is no `yes` parameter. `search_tools` finds tools by regular expression.

Commands without a tool: `auth login` and `auth logout` (a tool call should not handle the token), the three default-budget commands (local CLI configuration; pass `budget` instead), and `categories hide` / `categories unhide` (they only explain an API gap).

## Raw API access

```bash
ynab api GET /plans/{plan_id}/accounts
ynab api POST /plans/{plan_id}/payees --data '{"payee": {"name": "Coffee Shop"}}' --dry-run
```

`ynab api` sends the request as given and prints the response as received: **amounts are milliunits in both directions** (`-21400` is an outflow of 21.40), and nothing is converted. `{plan_id}` is replaced with the budget ID.

## API limitations

Things the YNAB API cannot do, so neither can this CLI; use the YNAB app:

- Update, close or delete an account, or set its last-reconciled date. `accounts reconcile` marks cleared transactions reconciled; press Reconcile in the app to record the date.
- Hide or unhide a category, or delete a category or category group.
- Category goals other than a "Needed for Spending" target that repeats monthly, weekly or yearly: the API can create or replace such a target, set its amount, next due date and set-aside/refill mode, or remove it. YNAB answers 200 even when it ignores a goal field, so `categories update` compares the response with the request and fails if the goal was not applied.
- Change the lines of an existing split. `transactions split --force` replaces the transaction with a new one instead (the ID changes).
- Unlink a matched transaction pair.

YNAB keeps a scheduled transaction whose first date is in the past even though the delete answers `deleted: true`. `scheduled delete` works around this by moving the first date forward before deleting, then checks that the schedule is gone.

Rate limit: 200 requests per hour per token. A rate-limited command exits with code 6; wait a few minutes and retry. Resolving a name costs one list request, so pass IDs in loops.

## Development

```bash
bun install
bun run dev accounts list    # run from source
bun run test                 # Vitest ("bun test" is disabled on purpose; see CLAUDE.md)
bun run typecheck && bun run lint
bun run docs                 # regenerate the command reference above
```

See [CLAUDE.md](./CLAUDE.md) for the architecture and the conventions every command must follow; `src/conventions.test.ts` enforces them.

## References

- [YNAB API documentation](https://api.ynab.com/)

## License

MIT
