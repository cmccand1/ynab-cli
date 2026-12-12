# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

YNAB CLI is a command-line interface and MCP server for You Need a Budget (YNAB), built for LLM agents and scripts. Every command prints JSON, takes all of its input from flags, arguments or stdin, and follows one set of conventions (below). Run `ynab --help` to see them as a user does.

## Development Commands

```bash
bun run dev <command>   # Run the CLI from source (same as: bun run src/cli.ts <command>)
bun run build           # Bundle src/cli.ts into dist/cli.js with tsup
bun run link            # Build and link globally (makes `ynab` available system-wide)

bun run typecheck       # tsc --noEmit
bun run lint            # oxlint src
bun run test            # Vitest (see Testing)
bun run docs            # Regenerate the command reference in README.md
```

## Architecture

```
src/cli.ts                      Entry point: parses argv, prints errors
src/program.ts                  Builds the Commander tree; usage errors as JSON; root help
src/commands/<resource>.ts      Commander wiring only: flags -> operation -> outputJson
src/mcp/tools/<resource>.ts     MCP ToolDefinition[]: zod params -> the SAME operation
src/mcp/server.ts               TOOLS (every tool), search_tools, the stdio server
src/mcp/registry.ts             runTool: strict argument check, result and error shape, tool hints
src/lib/operations/<resource>.ts  One function per operation: validate, call client, return data
src/lib/api-client.ts           YnabClient: the only code that calls the ynab SDK
```

An operation takes one options object whose keys are the CLI flag and argument names in camelCase (`{ account, since, dryRun, budget }`) and returns the data to print. The CLI command and the MCP tool both call it, so they validate, behave and answer identically. Operations never print and never exit; they throw `YnabCliError`.

Shared building blocks in `src/lib/`:

- **options.ts**: one builder per shared flag (`budgetOption`, `fieldsOption`, `limitOption`, `lastKnowledgeOption`, `dryRunOption`, `yesOption`, `activeOption`, `amountOption`, `approvedOption`, `clearedOption`, `flagColorOption`, `addTransactionFilterOptions`, `addListOutputOptions`, `addExamples`, `deprecatedOption` + `pick`). A flag that exists here is never declared inline.
- **option-help.ts**: `HELP.*` wording shared by CLI flags and MCP parameters. **mcp/params.ts** mirrors the builders as zod fragments.
- **resolve.ts**: `resolveAccountId`, `resolveCategoryId`, `resolveCategoryGroupId`, `resolvePayeeId` (ID, or exact name looked up).
- **list.ts**: `validateListOptions`, `shapeList`, `shapeItem`, `onlyActive`.
- **dry-run.ts**: `planRequest`, `dryRunResult`.
- **dates.ts**: `parseDate` (strict `YYYY-MM-DD`), `parseMonth` (`YYYY-MM`, `YYYY-MM-DD`, `current`), `currentMonth` (the UTC month, which is what YNAB means by `current`; never the local one).
- **input.ts**: `readJsonInput` (inline JSON, `@file`, `-` for stdin).
- **errors.ts**: `YnabCliError(detail, statusCode, { hint })`, `describeError`, exit codes.
- **output.ts**: `outputJson` (converts amounts), `outputError`; `raw()` in utils.ts marks a value that must print unconverted.
- **operations/transaction-list.ts**: `fetchTransactions` / `listTransactions`, behind every command that lists or aggregates transactions.
- **operations/write-fields.ts**: `buildSharedWriteFields`, the inputs transactions and scheduled transactions share.
- **category-goals.ts**: goal validation and the post-write check for category updates.
- **auth.ts** (OS keychain via @napi-rs/keyring), **config.ts** (default budget via `conf`).

## Conventions

`src/conventions.test.ts` checks these against the real command tree and MCP tool list; a command that breaks one fails there. It tells writes, lists and views apart by the command's name, so a command with a new kind of name must be added to one of those rules or to its `OTHER` list (the test fails until it is).

1. **Flags**: one spelling per concept. `--account`, `--category`, `--group`, `--payee`, `--budget` take an ID or an exact name; no `-id` suffixes. Old spellings stay as hidden `deprecatedOption`s. The same long flag has the same value placeholder everywhere.
2. **Required inputs** use `requiredOption`; enumerations use `Option.choices()` from a shared constant (and `z.enum` of the same constant in MCP). The operation validates too, because MCP callers skip Commander.
3. **Amounts** are currency units in and out, negative for outflow. Input goes through `amountToMilliunits`; output is converted by `outputJson` from YNAB's milliunits by field name (`amount`, `balance`, `*_balance`, `budgeted`, `activity`, `goal_target`, `*_amount`, ...; see `isAmountField` in utils.ts). Never convert output by hand: keep computed amounts in milliunits under a name the converter knows.
4. **Dates** are strict `YYYY-MM-DD`; months are `YYYY-MM`, `YYYY-MM-DD` or `current`.
5. **Booleans** that can go either way are `--flag [true|false]`. An empty string clears a value on update (`--memo ""`). An update with nothing to change is a 400.
6. **Lists** print a bare array, or `{ <key>: [...], server_knowledge }` with `--last-knowledge`. Every list takes `--fields` and `--limit`; `--active` where rows can be deleted, closed or hidden.
7. **Writes** return the entity written (deletes return the deleted entity); bulk writes return a count, `transaction_ids` and `server_knowledge`. No prose in results.
8. **Every write takes `--dry-run`**: `{ dry_run: true, requests: [{ method, path, body }], ...context }`, where the requests are exactly what the real run sends (bodies in milliunits). Parity tests prove this.
9. **Deletes need `--yes`** (or `--dry-run`). Nothing prompts, except `auth login` asking for the token when a person runs it at a terminal.
10. **JSON options** (`--transactions`, `--splits`, `--data`) accept inline JSON, `@file` or `-`.
11. **Errors** go to stderr as `{"error": {"name", "detail", "statusCode", "hint"}}`; stdout holds only results. Exit codes: 0 ok, 1 error, 2 invalid usage or input (400/422), 3 not authenticated (401/403), 4 not found (404), 5 conflict or failed check (409), 6 rate limited (429).
12. **Help**: a plain one or two sentence description, and examples through `addExamples` only.
13. **MCP**: one tool per command (`cli: '<resource> <verb>'`), whose parameters are the command's arguments and visible options in camelCase, minus `--yes`. Arguments are checked by `parseToolArguments` (registry.ts) against the tool's params as a strict schema, not by the SDK: an unknown parameter is a 400 in the same error object, with the nearest name in the hint, and nothing is sent.
14. **Names** are compared ignoring case and outer spaces, both when a name is looked up (resolve.ts; budgets in api-client.ts) and when a create refuses a duplicate.

## Adding a Command

1. Write the operation in `src/lib/operations/<resource>.ts` (validate first, then requests; return data).
2. Wire it in `src/commands/<resource>.ts` using the option builders; print with `outputJson`.
3. Add the MCP tool in `src/mcp/tools/<resource>.ts` calling the same operation.
4. Tests: a command test, and for a write a parity test (below).
5. `bun run docs` to refresh the README reference; `bun run test` runs the conventions test.

`src/commands/payees.ts`, `src/lib/operations/payees.ts` and `src/mcp/tools/payees.ts` are a compact example of all of it.

## Authentication and Budget Selection

1. Token: OS keychain (`ynab auth login`), then the `YNAB_API_KEY` environment variable.
2. Budget: `--budget <id-or-name>`, then the config file (`ynab budgets set-default`), then `YNAB_BUDGET_ID`.

## Testing

Tests run on Vitest: `bun run test [files] [-t name]`. `bun test` (Bun's own runner) is disabled on purpose, because it shares mocked modules between test files and gives wrong results.

- Command tests mock `../lib/api-client.js` and `../lib/output.js` and drive the Commander command.
- Parity tests (`src/lib/operations/*.parity.test.ts`) use the real client and the real SDK with a fake `fetch` (`withFakeApi` in `src/test-support/fake-api.ts`) and assert that a dry run's requests equal the real run's writes.
- `src/conventions.test.ts` enforces the conventions; `src/docs.test.ts` fails when the README reference is stale.
- `YNAB_API_URL` points the client at another base URL (a local stand-in for the API when trying the CLI end to end). `vitest.config.ts` clears it for the tests, so an exported value does not reach them.
- `src/program.test.ts` runs whole command lines through `createProgram()`: what the root options and the leaf options each take, and what `help` prints.

## API Limitations

YNAB API does not support updating or deleting accounts (creating is supported). That must be done through YNAB's web/mobile apps.

Categories: the PATCH body (`SaveCategory`) accepts only `name`, `note`, `category_group_id`, `goal_target`, `goal_target_date`, `goal_needs_whole_amount` and `goal_frequency` (monthly/weekly/yearly, always a NEED goal). There is no writable `hidden`, `goal_type` or cadence multiplier, and YNAB silently ignores unknown fields, so verify goal writes against the response (see `verifyGoalApplied`).

The `ynab` SDK is on v5. v5 inserted `untilDate` after `sinceDate` in the transaction list methods; when upgrading again, check positional parameters, not just types (`api-client.test.ts` pins them).

Before documenting an API limitation, confirm it against the SDK in `node_modules/ynab/dist/apis/` rather than prior docs.

## Build Configuration

- **tsup.config.ts**: bundles src/cli.ts into dist/cli.js as ESM and defines `__VERSION__` (src/lib/version.ts falls back to `0.0.0-dev` when run from source).
- **package.json**: type is "module" (ESM), main is dist/cli.js, bin is "ynab".
- The shebang `#!/usr/bin/env bun` in src/cli.ts makes dist/cli.js directly executable.
