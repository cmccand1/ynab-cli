import { Command, InvalidArgumentError, Option } from 'commander';
import { parseIntegerOption, parsePositiveIntegerOption, withErrorHandling } from '../lib/command-utils.js';
import { JSON_INPUT_HELP, readJsonInput } from '../lib/input.js';
import { TX_HELP } from '../lib/operations/transaction-help.js';
import type { TransactionListOptions } from '../lib/operations/transaction-list.js';
import {
  DEFAULT_TRANSFER_DAYS,
  MAX_TRANSFER_DAYS,
  approveTransactions,
  batchCreateTransactions,
  batchUpdateTransactions,
  createTransaction,
  deleteTransaction,
  findTransfers,
  refuseImport,
  listTransactions,
  searchTransactions,
  splitTransaction,
  summarizeTransactions,
  updateTransaction,
  viewTransaction,
  type FindTransfersOptions,
  type TransactionApproveOptions,
  type TransactionCreateOptions,
  type TransactionDeleteOptions,
  type TransactionSummaryOptions,
  type TransactionUpdateOptions,
} from '../lib/operations/transactions.js';
import { HELP } from '../lib/option-help.js';
import {
  addExamples,
  addListOutputOptions,
  addOptions,
  addTransactionFilterOptions,
  amountOption,
  approvedOption,
  budgetOption,
  clearedOption,
  dateOption,
  deprecatedOption,
  dryRunOption,
  fieldsOption,
  flagColorOption,
  pick,
  yesOption,
} from '../lib/options.js';
import { outputJson } from '../lib/output.js';

/** The old spellings of --payee and --category, still accepted on create and update. */
interface DeprecatedIdFlags {
  payeeId?: string;
  categoryId?: string;
}

const deprecatedIdOptions = (): Option[] => [
  deprecatedOption('--payee-id <id>', '--payee'),
  deprecatedOption('--category-id <id>', '--category'),
];

function parseDaysOption(value: string): number {
  const days = parseIntegerOption(value);
  if (days < 0 || days > MAX_TRANSFER_DAYS) throw new InvalidArgumentError(`Must be from 0 to ${MAX_TRANSFER_DAYS}.`);
  return days;
}

interface JsonBatchFlags {
  transactions: string;
  allowLinkedImportId?: boolean;
  budget?: string;
  dryRun?: boolean;
}

export function createTransactionsCommand(): Command {
  const cmd = new Command('transactions').description(TX_HELP.group);

  const list = cmd.command('list').description(TX_HELP.list);
  addOptions(list, budgetOption());
  addTransactionFilterOptions(list);
  addListOutputOptions(list);
  addExamples(list, [
    'ynab transactions list --since 2026-01-01 --fields id,date,amount,payee_name,category_name',
    'ynab transactions list --account Checking --approved false',
    'ynab transactions list --month 2026-03 --category Groceries --max-amount -50',
    'ynab transactions list --type uncategorized --limit 20',
    'ynab transactions list --last-knowledge 12345',
  ]);
  list.action(
    withErrorHandling(async (options: TransactionListOptions) => {
      outputJson(await listTransactions(options));
    })
  );

  const view = cmd.command('view').description(TX_HELP.view).argument('<id>', TX_HELP.id);
  addOptions(view, budgetOption(), fieldsOption());
  addExamples(view, [
    'ynab transactions view <id>',
    'ynab transactions view <id> --fields id,date,amount,subtransactions',
  ]);
  view.action(
    withErrorHandling(async (id: string, options: { budget?: string; fields?: string }) => {
      outputJson(await viewTransaction({ ...options, id }));
    })
  );

  const create = cmd
    .command('create')
    .description(TX_HELP.create)
    .requiredOption('--account <id-or-name>', HELP.account);
  addOptions(
    create,
    amountOption().makeOptionMandatory(),
    dateOption(TX_HELP.createDate),
    new Option('--payee <id-or-name>', TX_HELP.createPayee),
    new Option('--payee-name <name>', HELP.payeeName),
    new Option('--category <id-or-name>', HELP.category),
    new Option('--memo <memo>', HELP.memo),
    new Option('--splits <json>', `JSON array of ${TX_HELP.createSplits}. ${JSON_INPUT_HELP}`),
    clearedOption(),
    approvedOption(TX_HELP.createApproved),
    flagColorOption(),
    new Option('--import-id <id>', `${TX_HELP.importId} (--allow-linked-import-id)`),
    new Option('--allow-linked-import-id', TX_HELP.allowLinkedImportId),
    budgetOption(),
    dryRunOption(),
    ...deprecatedIdOptions()
  );
  addExamples(
    create,
    [
      'ynab transactions create --account Checking --amount -12.50 --payee-name "Corner Cafe" --category "Dining Out"',
      'ynab transactions create --account Checking --amount 1500 --payee Employer --date 2026-03-01 --cleared cleared --approved',
      'ynab transactions create --account Cash --amount -40 --memo "Farmers market" --flag-color green --import-id cash:2026-03-01:1',
      'ynab transactions create --account Checking --amount -42.50 --payee-name Grocer --splits \'[{"amount": -30, "category_id": "<category-id>"}, {"amount": -12.50, "category_id": "<category-id>"}]\'',
      'ynab transactions create --account Checking --amount -12.50 --payee-name "Corner Cafe" --dry-run',
    ],
    '--account and --amount are required. Returns the created transaction.\n' +
      'To move money between two accounts, pass the other account\'s transfer payee as --payee\n' +
      '(transfer_payee_id in "ynab accounts list").'
  );
  create.action(
    withErrorHandling(async (options: Omit<TransactionCreateOptions, 'splits'> & { splits?: string } & DeprecatedIdFlags) => {
      const { payeeId, categoryId, splits, ...flags } = options;
      outputJson(
        await createTransaction({
          ...flags,
          payee: pick(flags.payee, payeeId),
          category: pick(flags.category, categoryId),
          ...(splits !== undefined ? { splits: await readJsonInput(splits, '--splits') } : {}),
        })
      );
    })
  );

  const update = cmd.command('update').description(TX_HELP.update).argument('<id>', TX_HELP.id);
  addOptions(
    update,
    new Option('--account <id-or-name>', TX_HELP.updateAccount),
    amountOption(),
    dateOption(),
    new Option('--payee <id-or-name>', TX_HELP.updatePayee),
    new Option('--payee-name <name>', HELP.payeeName),
    new Option('--category <id-or-name>', TX_HELP.updateCategory),
    new Option('--memo <memo>', TX_HELP.updateMemo),
    clearedOption(),
    approvedOption(),
    flagColorOption(true),
    budgetOption(),
    dryRunOption(),
    ...deprecatedIdOptions()
  );
  addExamples(
    update,
    [
      'ynab transactions update <id> --category Groceries --approved',
      'ynab transactions update <id> --amount -21.40 --memo "Lunch with Sam"',
      'ynab transactions update <id> --memo "" --flag-color ""',
      'ynab transactions update <id> --approved false',
      'ynab transactions update <id> --category Groceries --dry-run',
    ],
    'Returns the updated transaction. YNAB does not change the date, amount or category of a\n' +
      'split transaction; change its lines with "ynab transactions split <id> --force".'
  );
  update.action(
    withErrorHandling(async (id: string, options: Omit<TransactionUpdateOptions, 'id'> & DeprecatedIdFlags) => {
      const { payeeId, categoryId, ...flags } = options;
      outputJson(
        await updateTransaction({
          ...flags,
          id,
          payee: pick(flags.payee, payeeId),
          category: pick(flags.category, categoryId),
        })
      );
    })
  );

  const del = cmd.command('delete').description(TX_HELP.delete).argument('<id>', TX_HELP.id);
  addOptions(del, budgetOption(), yesOption(), dryRunOption());
  addExamples(
    del,
    ['ynab transactions delete <id> --dry-run', 'ynab transactions delete <id> --yes'],
    'Returns the deleted transaction.'
  );
  del.action(
    withErrorHandling(async (id: string, options: Omit<TransactionDeleteOptions, 'id'>) => {
      outputJson(await deleteTransaction({ ...options, id }));
    })
  );

  const importCmd = cmd.command('import').description(TX_HELP.import);
  addOptions(importCmd, budgetOption());
  addExamples(
    importCmd,
    ['ynab transactions import', 'ynab transactions list --since 2026-03-01 --type unapproved'],
    'Always exits 1 with statusCode 501 and sends nothing. The second example lists what the\n' +
      'bank feeds brought in.'
  );
  importCmd.action(
    withErrorHandling(async () => {
      refuseImport();
    })
  );

  const split = cmd
    .command('split')
    .description(TX_HELP.split)
    .argument('<id>', TX_HELP.id)
    .requiredOption('--splits <json>', `JSON array of ${TX_HELP.splits}. ${JSON_INPUT_HELP}`);
  addOptions(split, new Option('-f, --force', TX_HELP.force), budgetOption(), dryRunOption());
  addExamples(
    split,
    [
      'ynab transactions split <id> --splits \'[{"amount": -30, "category_id": "<category-id>"}, {"amount": -12.50, "category_id": "<category-id>", "memo": "Snacks"}]\'',
      'ynab transactions split <id> --splits @splits.json --dry-run',
      'ynab transactions split <id> --splits @splits.json --force',
      'cat splits.json | ynab transactions split <id> --splits -',
    ],
    'Returns the transaction with its subtransactions. With --force the result is the new\n' +
      'transaction plus replaced_transaction_id, the ID that no longer exists.'
  );
  split.action(
    withErrorHandling(
      async (id: string, options: { splits: string; force?: boolean; budget?: string; dryRun?: boolean }) => {
        const splits = await readJsonInput(options.splits, '--splits');
        outputJson(await splitTransaction({ ...options, id, splits }));
      }
    )
  );

  const batchUpdate = cmd
    .command('batch-update')
    .description(TX_HELP.batchUpdate)
    .requiredOption('--transactions <json>', `JSON array of ${TX_HELP.batchUpdateTransactions}. ${JSON_INPUT_HELP}`);
  addOptions(batchUpdate, budgetOption(), dryRunOption());
  addExamples(
    batchUpdate,
    [
      'ynab transactions batch-update --transactions \'[{"id": "<id>", "category_id": "<category-id>", "approved": true}, {"id": "<id>", "memo": null}]\'',
      'ynab transactions batch-update --transactions @updates.json --dry-run',
      'cat updates.json | ynab transactions batch-update --transactions -',
    ],
    'Returns { updated, transaction_ids, server_knowledge }: what YNAB saved, not what was sent.\n' +
      'To set a payee by name, pass "payee_name"; "payee_id": null removes the payee.'
  );
  batchUpdate.action(
    withErrorHandling(async (options: JsonBatchFlags) => {
      const transactions = await readJsonInput(options.transactions, '--transactions');
      outputJson(await batchUpdateTransactions({ ...options, transactions }));
    })
  );

  const batchCreate = cmd
    .command('batch-create')
    .description(TX_HELP.batchCreate)
    .requiredOption('--transactions <json>', `JSON array of ${TX_HELP.batchCreateTransactions}. ${JSON_INPUT_HELP}`);
  addOptions(
    batchCreate,
    new Option('--allow-linked-import-id', TX_HELP.batchAllowLinkedImportId),
    budgetOption(),
    dryRunOption()
  );
  addExamples(
    batchCreate,
    [
      'ynab transactions batch-create --transactions \'[{"account_id": "<account-id>", "date": "2026-03-01", "amount": -27, "payee_name": "Corner Cafe", "import_id": "cafe:2026-03-01:1"}]\'',
      'ynab transactions batch-create --transactions @new.json --dry-run',
      'cat new.json | ynab transactions batch-create --transactions -',
    ],
    'Returns { created, transaction_ids, duplicate_import_ids, server_knowledge }. A transaction whose\n' +
      'import_id already exists on its account is skipped and reported in duplicate_import_ids, so a\n' +
      'retry cannot create duplicates. import_id is refused on bank-linked accounts unless\n' +
      '--allow-linked-import-id is passed.'
  );
  batchCreate.action(
    withErrorHandling(async (options: JsonBatchFlags) => {
      const transactions = await readJsonInput(options.transactions, '--transactions');
      outputJson(await batchCreateTransactions({ ...options, transactions }));
    })
  );

  const approve = cmd
    .command('approve')
    .description(TX_HELP.approve)
    .argument('[ids...]', TX_HELP.ids);
  addOptions(approve, budgetOption());
  addTransactionFilterOptions(approve, { omit: ['type', 'approved'] });
  addOptions(approve, new Option('--all', TX_HELP.all), dryRunOption());
  addExamples(
    approve,
    [
      'ynab transactions approve <id> <id>',
      'ynab transactions approve --account Checking --until 2026-09-30 --dry-run',
      'ynab transactions approve --payee "Corner Cafe" --since 2026-09-01',
      'ynab transactions approve --all',
    ],
    'Returns { approved, transaction_ids, server_knowledge }: what YNAB saved. A split transaction\n' +
      'is approved as a whole, also when only one of its lines matches --category or --payee.'
  );
  approve.action(
    withErrorHandling(async (ids: string[], options: Omit<TransactionApproveOptions, 'ids'>) => {
      outputJson(await approveTransactions({ ...options, ids }));
    })
  );

  const search = cmd.command('search').description(TX_HELP.search);
  addOptions(
    search,
    new Option('--memo <memo>', TX_HELP.searchMemo),
    new Option('--payee-name <name>', TX_HELP.searchPayeeName),
    amountOption(TX_HELP.searchAmount),
    budgetOption()
  );
  addTransactionFilterOptions(search);
  addListOutputOptions(search);
  addExamples(
    search,
    [
      'ynab transactions search --memo coffee --since 2026-01-01',
      'ynab transactions search --payee-name amazon --max-amount -100 --fields id,date,amount,payee_name',
      'ynab transactions search --amount -42.17 --account Checking',
    ],
    'At least one of --memo, --payee-name and --amount is needed; given together, all must match.'
  );
  search.action(
    withErrorHandling(async (options: TransactionListOptions) => {
      outputJson(await searchTransactions(options));
    })
  );

  const summary = cmd.command('summary').description(TX_HELP.summary);
  addOptions(summary, budgetOption());
  addTransactionFilterOptions(summary);
  addOptions(summary, new Option('--top <n>', TX_HELP.top).argParser(parsePositiveIntegerOption));
  addExamples(
    summary,
    [
      'ynab transactions summary --month current',
      'ynab transactions summary --since 2026-01-01 --until 2026-03-31 --top 10',
      'ynab transactions summary --account Checking --approved false',
    ],
    'Returns { total_count, total_amount, date_range, by_payee, by_category, by_cleared_status,\n' +
      'by_approval_status }; every breakdown entry has a count and a total_amount.'
  );
  summary.action(
    withErrorHandling(async (options: TransactionSummaryOptions) => {
      outputJson(await summarizeTransactions(options));
    })
  );

  const findTransfersCmd = cmd
    .command('find-transfers')
    .description(TX_HELP.findTransfers)
    .argument('<id>', TX_HELP.id);
  addOptions(
    findTransfersCmd,
    new Option('--days <n>', TX_HELP.days).argParser(parseDaysOption).default(DEFAULT_TRANSFER_DAYS),
    new Option('--since <date>', TX_HELP.findSince),
    budgetOption()
  );
  addExamples(
    findTransfersCmd,
    ['ynab transactions find-transfers <id>', 'ynab transactions find-transfers <id> --days 7'],
    'Returns { source, candidates }; each candidate has the transaction, date_difference_days,\n' +
      'already_linked and has_transfer_payee. Nothing is changed.'
  );
  findTransfersCmd.action(
    withErrorHandling(async (id: string, options: Omit<FindTransfersOptions, 'id'>) => {
      outputJson(await findTransfers({ ...options, id }));
    })
  );

  return cmd;
}
