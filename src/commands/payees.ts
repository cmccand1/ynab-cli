import { Command, Option } from 'commander';
import { withErrorHandling } from '../lib/command-utils.js';
import { HELP } from '../lib/option-help.js';
import {
  activeOption,
  addExamples,
  addListOutputOptions,
  addOptions,
  addTransactionFilterOptions,
  budgetOption,
  dryRunOption,
  fieldsOption,
  yesOption,
} from '../lib/options.js';
import { parseBooleanOption } from '../lib/command-utils.js';
import {
  PAYEE_CATEGORIZATIONS,
  createPayee,
  deletePayee,
  listPayeeLocations,
  listPayeeTransactions,
  listPayees,
  updatePayee,
  viewPayee,
  viewPayeeLocation,
  type PayeeDeleteOptions,
  type PayeeUpdateOptions,
} from '../lib/operations/payees.js';
import type { ListOutputOptions } from '../lib/list.js';
import type { TransactionListOptions } from '../lib/operations/transaction-list.js';
import { outputJson } from '../lib/output.js';

export function createPayeesCommand(): Command {
  const cmd = new Command('payees').description('List, create, rename, hide and delete payees');

  const list = cmd.command('list').description('List payees');
  addOptions(list, budgetOption(), activeOption());
  addListOutputOptions(list);
  addExamples(list, [
    'ynab payees list --fields id,name',
    'ynab payees list --active --limit 50',
    'ynab payees list --last-knowledge 1234',
  ]);
  list.action(
    withErrorHandling(async (options: { budget?: string; active?: boolean } & ListOutputOptions) => {
      outputJson(await listPayees(options));
    })
  );

  const view = cmd.command('view').description('Show one payee').argument('<payee>', HELP.payee);
  addOptions(view, budgetOption(), fieldsOption());
  addExamples(view, ['ynab payees view "Corner Cafe"', 'ynab payees view <payee-id> --fields id,name,hidden']);
  view.action(
    withErrorHandling(async (payee: string, options: { budget?: string; fields?: string }) => {
      outputJson(await viewPayee({ ...options, payee }));
    })
  );

  const create = cmd
    .command('create')
    .description('Create a payee. YNAB refuses a name that another payee already has (ignoring case)')
    .requiredOption('--name <name>', 'Payee name');
  addOptions(create, budgetOption(), dryRunOption());
  addExamples(create, ['ynab payees create --name "Corner Cafe"', 'ynab payees create --name "Corner Cafe" --dry-run']);
  create.action(
    withErrorHandling(async (options: { name: string; budget?: string; dryRun?: boolean }) => {
      outputJson(await createPayee(options));
    })
  );

  const update = cmd
    .command('update')
    .description('Rename or hide a payee, or set how YNAB categorizes its transactions')
    .argument('<payee>', HELP.payee)
    .option('--name <name>', 'New payee name')
    .addOption(
      new Option('--hidden [true|false]', 'Hide the payee; pass false to show it again').argParser(parseBooleanOption)
    )
    .addOption(
      new Option(
        '--categorization <mode>',
        'How new transactions for this payee are categorized: history (most recent category), fixed (always --default-category) or none'
      ).choices([...PAYEE_CATEGORIZATIONS])
    )
    .option(
      '--default-category <id-or-name>',
      'Category always used when --categorization is fixed (ID or exact name); pass "" to clear it'
    );
  addOptions(update, budgetOption(), dryRunOption());
  addExamples(
    update,
    [
      'ynab payees update "Cafe" --name "Corner Cafe"',
      'ynab payees update <payee-id> --hidden',
      'ynab payees update <payee-id> --hidden false',
      'ynab payees update "Landlord" --categorization fixed --default-category "Rent"',
      'ynab payees update <payee-id> --name "Corner Cafe" --dry-run',
    ],
    'Transfer payees cannot be renamed or hidden.'
  );
  update.action(
    withErrorHandling(async (payee: string, options: Omit<PayeeUpdateOptions, 'payee'>) => {
      outputJson(await updatePayee({ ...options, payee }));
    })
  );

  const del = cmd
    .command('delete')
    .description(
      'Delete a payee. Its transactions, scheduled transactions, rename rules and locations move to --replacement; without one they are left with no payee'
    )
    .argument('<payee>', HELP.payee)
    .option('--replacement <id-or-name>', 'Payee that takes over the deleted payee\'s transactions (ID or exact name)');
  addOptions(del, budgetOption(), yesOption(), dryRunOption());
  addExamples(
    del,
    [
      'ynab payees delete "Cafe (old)" --replacement "Corner Cafe" --dry-run',
      'ynab payees delete "Cafe (old)" --replacement "Corner Cafe" --yes',
      'ynab payees delete <payee-id> --yes',
    ],
    'Transfer payees and the Starting Balance and balance adjustment payees cannot be deleted.'
  );
  del.action(
    withErrorHandling(async (payee: string, options: Omit<PayeeDeleteOptions, 'payee'>) => {
      outputJson(await deletePayee({ ...options, payee }));
    })
  );

  const locations = cmd
    .command('locations')
    .description('List payee locations: all of them, or those of one payee')
    .argument('[payee]', HELP.payee);
  addOptions(locations, budgetOption());
  addListOutputOptions(locations, { lastKnowledge: false });
  addExamples(locations, ['ynab payees locations', 'ynab payees locations "Corner Cafe"']);
  locations.action(
    withErrorHandling(
      async (payee: string | undefined, options: { budget?: string; fields?: string; limit?: number }) => {
        outputJson(await listPayeeLocations({ ...options, payee }));
      }
    )
  );

  const location = cmd.command('location').description('Show one payee location').argument('<id>', 'Payee location ID');
  addOptions(location, budgetOption(), fieldsOption());
  addExamples(location, ['ynab payees location <location-id>']);
  location.action(
    withErrorHandling(async (id: string, options: { budget?: string; fields?: string }) => {
      outputJson(await viewPayeeLocation({ ...options, id }));
    })
  );

  const transactions = cmd
    .command('transactions')
    .description('List the transactions of one payee')
    .argument('<payee>', HELP.payee);
  addOptions(transactions, budgetOption());
  addTransactionFilterOptions(transactions, { omit: ['payee'] });
  addListOutputOptions(transactions);
  addExamples(transactions, [
    'ynab payees transactions "Corner Cafe" --since 2026-01-01',
    'ynab payees transactions <payee-id> --approved false --fields id,date,amount,memo',
  ]);
  transactions.action(
    withErrorHandling(async (payee: string, options: TransactionListOptions) => {
      outputJson(await listPayeeTransactions({ ...options, payee }));
    })
  );

  return cmd;
}
