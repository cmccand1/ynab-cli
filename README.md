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

When a person runs a command at a terminal with the token in `YNAB_API_KEY`, a short note about the keychain is printed to stderr once. It is never printed when stderr is not a terminal, so a script or an agent that captures stderr sees JSON only.

Pick the budget once, or per command:

```bash
ynab budgets list --fields id,name
ynab budgets set-default "Household"        # ID or name
ynab accounts list --budget "Side Business" # overrides the default
```

The budget is taken from `--budget`, then from `ynab budgets set-default`, then from `YNAB_BUDGET_ID`. Where the config file cannot be created (a read-only home directory, a container), there is simply no stored default, and `--budget` or `YNAB_BUDGET_ID` decides. A config file that is there but damaged or unreadable is an error instead, because the default it holds is unknown; `--budget` still works.

## Conventions

These hold for every command. `ynab --help` prints the same list, and each command's `--help` ends with examples.

| | |
| --- | --- |
| **Output** | One JSON document on stdout. `--compact` (`-c`) prints it on one line. |
| **Errors** | One JSON document on stderr, nothing on stdout: `{"error": {"name", "detail", "statusCode", "hint"}}`. `hint` says what to run or change. |
| **Exit codes** | `0` ok, `2` invalid usage or input, `3` not authenticated, `4` not found, `5` conflict or failed check, `6` rate limited, `1` anything else (no network, not supported by the API, a YNAB server error); the error's `statusCode` says which. |
| **Amounts** | Currency units in and out (`12.34`), negative for an outflow. Never YNAB's milliunits, except in `ynab api` and inside `--dry-run` request bodies, which show exactly what goes over the wire. |
| **Dates** | `YYYY-MM-DD`, checked strictly. Months are `YYYY-MM` or `current` (the month it is in UTC, which is how YNAB counts it). |
| **Names** | Budgets, accounts, categories, category groups and payees are given by ID or by exact name: `--account Checking`, `--category "Dining Out"`. An ambiguous name is an error that lists the IDs. |
| **Lists** | A JSON array. `--fields id,name` keeps only those fields, `--limit 20` caps the rows, `--active` leaves out deleted, closed and hidden rows. With `--last-knowledge <n>` (a delta request, which cannot take `--limit`) the result is `{"<rows>": [...], "server_knowledge": n}`; a delta reports deletions as rows with `deleted: true`, which `--active` would drop. |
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
      "body": { "transaction": { "account_id": "<account-id>", "date": "2026-12-07", "amount": -21400, "payee_id": null, "payee_name": "Corner Cafe" } }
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

### `ynab auth`

Store, check and remove the YNAB access token

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab auth login` |  | Check a personal access token with YNAB and store it in the OS keychain. The token is stored only after YNAB accepts it, so a wrong token never replaces a working one |
| `ynab auth status` | `check_auth` | Say whether a working access token is configured, where it comes from (keychain or YNAB_API_KEY) and whose it is. Not being logged in is an answer, not an error |
| `ynab auth logout` |  | Remove the token from the OS keychain and forget the default budget. YNAB_API_KEY, if set, still applies |

### `ynab user`

The YNAB user the access token belongs to

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab user info` | `get_user` | Show the user the access token belongs to ({ id }) |

### `ynab budgets`

List budgets, show one, and choose the default budget for other commands

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab budgets list` | `list_budgets` | List the budgets this token can open, most recently used first as YNAB orders them |
| `ynab budgets view [budget]` | `get_budget` | Show a whole budget: every account, category, payee, transaction and scheduled transaction in one large answer. Narrow it with --fields, or use the list commands of each resource instead |
| `ynab budgets settings [budget]` | `get_budget_settings` | Show the date and currency format of a budget |
| `ynab budgets set-default <budget>` |  | Make a budget the default for every command that takes --budget, saved in the ynab-cli config file |
| `ynab budgets get-default` |  | Show the default budget and where it comes from: the config file, or YNAB_BUDGET_ID. Sends no request |
| `ynab budgets clear-default` |  | Forget the default budget saved in the config file. YNAB_BUDGET_ID, if set, still applies |

### `ynab accounts`

List, view, create and reconcile accounts

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab accounts list` | `list_accounts` | List accounts with their balances, closed accounts included |
| `ynab accounts view <account>` | `get_account` | Show one account: its type, balances, and whether it is closed or linked to a bank |
| `ynab accounts create --name <name> --type <type> --balance <amount>` | `create_account` | Create an account with an opening balance. A name that an open account already has (ignoring case) is refused, because accounts are referred to by name |
| `ynab accounts transactions <account>` | `list_transactions_by_account` | List the transactions of one account |
| `ynab accounts reconcile <account> --balance <amount>` | `reconcile_account` | Reconcile an account against its real cleared balance: check that YNAB's cleared balance equals it, then mark every cleared transaction reconciled. Uncleared (pending) transactions are left alone |

### `ynab categories`

List, create, rename and move categories and category groups, set goals, and assign money to a category

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab categories list` | `list_categories` | List category groups, each with its categories in a "categories" array (amounts are for the current month). With --flat, list the categories themselves |
| `ynab categories view <category>` | `get_category` | Show one category. Its amounts (budgeted, activity, balance) are for the current month unless --month is given |
| `ynab categories create --name <name> --group <id-or-name>` | `create_category` | Create a category in an existing category group, optionally with a goal. Fails if the group already has a category with that name |
| `ynab categories create-group --name <name>` | `create_category_group` | Create a category group. Fails if a group with that name already exists |
| `ynab categories update-group <group> --name <name>` | `update_category_group` | Rename a category group. Fails if another group already has the new name |
| `ynab categories update <category>` | `update_category` | Rename a category, change its note, move it to another group, or set, reshape or remove its goal (target) |
| `ynab categories hide <category>` |  | Not supported by the YNAB API: always fails, saying how to hide the category in the YNAB app |
| `ynab categories unhide <category>` |  | Not supported by the YNAB API: always fails, saying how to unhide the category in the YNAB app |
| `ynab categories budget <category> --month <month> --amount <amount>` | `update_month_category` | Set the amount assigned to a category in one month. The amount is the new total for that month in currency units, not a change to it |
| `ynab categories transactions <category>` | `list_transactions_by_category` | List the transactions of one category |

### `ynab transactions`

List, search, summarize, create, update, split, approve and delete transactions

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab transactions list` | `list_transactions` | List transactions, narrowed by any combination of the filters. Each row is a YNAB transaction; when filtered by category or payee, YNAB returns one row per split line instead (see each row's "type" and "parent_transaction_id") |
| `ynab transactions view <id>` | `get_transaction` | Show one transaction, including the lines of a split (its subtransactions) |
| `ynab transactions create --account <id-or-name> --amount <amount>` | `create_transaction` | Create one transaction. The amount is in currency units, negative for an outflow; YNAB refuses a date in the future (that is a scheduled transaction) |
| `ynab transactions update <id>` | `update_transaction` | Change one transaction: only the fields passed are sent. An empty string clears the memo, category, payee or flag color |
| `ynab transactions delete <id>` | `delete_transaction` | Delete one transaction. This cannot be undone |
| `ynab transactions import` |  | Not supported by the YNAB API any more: always fails, because linked accounts import on their own and there is nothing to trigger |
| `ynab transactions split <id> --splits <json>` | `split_transaction` | Split one transaction into lines (subtransactions), each with its own amount and category. The line amounts must add up to the transaction amount; a transaction that is already split can only be replaced by a new one, which the force option allows |
| `ynab transactions batch-update --transactions <json>` | `batch_update_transactions` | Update many transactions in one request. Each item names a transaction by id (or import_id) and carries only the fields to change, under YNAB's field names, with IDs rather than names and amounts in currency units. YNAB does not change the date, amount or category of a split transaction |
| `ynab transactions batch-create --transactions <json>` | `batch_create_transactions` | Create many transactions in one request. Each item uses YNAB's field names (account_id, date, amount, ...), with IDs rather than names and amounts in currency units |
| `ynab transactions approve [ids...]` | `approve_transactions` | Approve unapproved transactions in bulk: the IDs given, those matching the filters, or every unapproved transaction in the budget |
| `ynab transactions search` | `search_transactions` | Find transactions whose memo or payee name contains a text, or whose amount is exactly a value; the other filters narrow the search further. Without a date filter the whole history of the budget is searched |
| `ynab transactions summary` | `summarize_transactions` | Summarize the matching transactions: count, net amount and date range, with breakdowns by payee, category, cleared status and approval. Outflows are negative; the payee and category breakdowns are sorted by size |
| `ynab transactions find-transfers <id>` | `find_transfer_candidates` | Find transactions that could be the other side of a transfer: the opposite amount, in another account, dated within the given number of days of this transaction. Each candidate says whether it is already part of a transfer |

### `ynab scheduled`

List, create, change and delete scheduled (upcoming and repeating) transactions

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab scheduled list` | `list_scheduled_transactions` | List scheduled transactions: the upcoming and repeating transactions YNAB enters on their dates. Each has its next date (date_next), frequency, amount, account, payee and category |
| `ynab scheduled view <id>` | `get_scheduled_transaction` | Show one scheduled transaction: its first and next date, frequency, amount, account, payee and category, plus the subtransactions of a split |
| `ynab scheduled create --account <id-or-name> --date <date> --amount <amount> --frequency <frequency>` | `create_scheduled_transaction` | Create a scheduled transaction: YNAB enters it on its first date (in the future, at most 5 years ahead) and then again at the chosen frequency. Returns the scheduled transaction |
| `ynab scheduled update <id>` | `update_scheduled_transaction` | Change a scheduled transaction and return it as saved: only what is passed changes, the rest is kept. An empty string clears the payee, category, memo or flag color |
| `ynab scheduled delete <id>` | `delete_scheduled_transaction` | Delete a scheduled transaction and return it. One that has already produced transactions is first moved to its next date, because YNAB otherwise keeps it; the delete is then checked |

### `ynab payees`

List, create, rename, hide and delete payees

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab payees list` | `list_payees` | List payees |
| `ynab payees view <payee>` | `get_payee` | Show one payee |
| `ynab payees create --name <name>` | `create_payee` | Create a payee. YNAB refuses a name that another payee already has (ignoring case) |
| `ynab payees update <payee>` | `update_payee` | Rename or hide a payee, or set how YNAB categorizes its transactions |
| `ynab payees delete <payee>` | `delete_payee` | Delete a payee. Its transactions, scheduled transactions, rename rules and locations move to --replacement; without one they are left with no payee |
| `ynab payees locations [payee]` | `list_payee_locations` | List payee locations: all of them, or those of one payee |
| `ynab payees location <id>` | `get_payee_location` | Show one payee location |
| `ynab payees transactions <payee>` | `list_transactions_by_payee` | List the transactions of one payee |

### `ynab months`

Budget months: what was assigned, spent and left in each category, month by month

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab months list` | `list_budget_months` | List the budget months, each with its income, assigned, activity, Ready to Assign and age of money |
| `ynab months view <month>` | `get_budget_month` | Show one budget month: its totals and every category with what was assigned, spent and is available that month |
| `ynab months transactions <month>` | `list_transactions_by_month` | List the transactions of one budget month |

### `ynab money-movements`

Money moved between categories, as YNAB records it when you assign or move money

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab money-movements list` | `list_money_movements` | List money movements: each moves an amount from one category (from_category_id) to another (to_category_id) in a budget month. Movements made together share a money_movement_group_id |
| `ynab money-movements groups` | `list_money_movement_groups` | List money movement groups: the moves made together in one action, with when and by whom |

### `ynab api`

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab api <method> <path>` | `raw_api_call` | Send any request to the YNAB API and print the answer as YNAB sends it. Unlike every other command, amounts are milliunits both ways (-21400 is -21.40) and no names are looked up |

### `ynab mcp`

| Command | MCP tool | What it does |
| --- | --- | --- |
| `ynab mcp` |  | Run the YNAB MCP server on stdio. Its tools mirror the CLI commands: same inputs, same results |

<!-- commands:end -->

## MCP server

```bash
ynab mcp
```

runs the same operations as a Model Context Protocol server over stdio. Each tool in the table above takes the same inputs as its command (flag and argument names in camelCase: `--last-knowledge` is `lastKnowledge`), validates them the same way, and returns the same JSON; errors use the same `{"error": {...}}` object. A parameter the tool does not have (a misspelled `dry_run`, an old name such as `budgetId`) is refused before anything is sent, with the name that was probably meant in the hint, as an unknown flag is on the command line. Tools carry read-only and destructive hints so a host can ask for approval where it matters, which is why there is no `yes` parameter. `search_tools` finds tools by regular expression.

Commands without a tool: `auth login` and `auth logout` (a tool call should not handle the token), the three default-budget commands (local CLI configuration; pass `budget` instead), and `categories hide` / `categories unhide` and `transactions import` (they only explain an API gap).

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
- Write the lines of a split scheduled transaction. `scheduled update` refuses a split schedule rather than flatten it.
- Import from linked accounts on request: bank feeds import on their own, and `transactions import` says so.
- Goal frequency or set-aside/refill mode on a credit card payment category, or any of the goal shape (frequency, date, mode) on a category paired to a loan account.
- Unlink a matched transaction pair.

YNAB keeps a scheduled transaction whose first date is in the past even though the delete answers `deleted: true`. `scheduled delete` works around this by moving the first date forward before deleting, then checks that the schedule is gone. It skips that step for a split schedule (the update would remove its lines) and fails if the delete did not stick.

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
