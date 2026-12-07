import { Command, Option } from 'commander';
import { withErrorHandling } from '../lib/command-utils.js';
import type { ListOutputOptions } from '../lib/list.js';
import {
  ACCOUNT_HELP,
  ACCOUNT_TYPES,
  createAccount,
  listAccountTransactions,
  listAccounts,
  reconcileAccount,
  viewAccount,
  type AccountCreateOptions,
  type AccountReconcileOptions,
} from '../lib/operations/accounts.js';
import type { TransactionListOptions } from '../lib/operations/transaction-list.js';
import { HELP } from '../lib/option-help.js';
import {
  activeOption,
  addExamples,
  addListOutputOptions,
  addOptions,
  addTransactionFilterOptions,
  amountOption,
  budgetOption,
  dryRunOption,
  fieldsOption,
} from '../lib/options.js';
import { outputJson } from '../lib/output.js';

export function createAccountsCommand(): Command {
  const cmd = new Command('accounts').description('List, view, create and reconcile accounts');

  const list = cmd.command('list').description(ACCOUNT_HELP.list);
  addOptions(list, budgetOption(), activeOption());
  addListOutputOptions(list);
  addExamples(list, [
    'ynab accounts list --active --fields id,name,type,balance',
    'ynab accounts list --limit 5',
    'ynab accounts list --last-knowledge 1234',
  ]);
  list.action(
    withErrorHandling(async (options: { budget?: string; active?: boolean } & ListOutputOptions) => {
      outputJson(await listAccounts(options));
    })
  );

  const view = cmd.command('view').description(ACCOUNT_HELP.view).argument('<account>', HELP.account);
  addOptions(view, budgetOption(), fieldsOption());
  addExamples(view, [
    'ynab accounts view "Checking"',
    'ynab accounts view <account-id> --fields id,name,balance,cleared_balance,uncleared_balance',
  ]);
  view.action(
    withErrorHandling(async (account: string, options: { budget?: string; fields?: string }) => {
      outputJson(await viewAccount({ ...options, account }));
    })
  );

  const create = cmd
    .command('create')
    .description(ACCOUNT_HELP.create)
    .requiredOption('--name <name>', ACCOUNT_HELP.name)
    .addOption(new Option('--type <type>', ACCOUNT_HELP.type).choices([...ACCOUNT_TYPES]).makeOptionMandatory())
    .addOption(amountOption(ACCOUNT_HELP.openingBalance, '--balance <amount>').makeOptionMandatory());
  addOptions(create, budgetOption(), dryRunOption());
  addExamples(
    create,
    [
      'ynab accounts create --name "Emergency Fund" --type savings --balance 2500',
      'ynab accounts create --name "Visa" --type creditCard --balance -250.00',
      'ynab accounts create --name "Emergency Fund" --type savings --balance 2500 --dry-run',
    ],
    ACCOUNT_HELP.createNote
  );
  create.action(
    withErrorHandling(async (options: AccountCreateOptions) => {
      outputJson(await createAccount(options));
    })
  );

  const transactions = cmd
    .command('transactions')
    .description(ACCOUNT_HELP.transactions)
    .argument('<account>', HELP.account);
  addOptions(transactions, budgetOption());
  addTransactionFilterOptions(transactions, { omit: ['account'] });
  addListOutputOptions(transactions);
  addExamples(transactions, [
    'ynab accounts transactions "Checking" --since 2026-01-01 --fields id,date,amount,payee_name,cleared',
    'ynab accounts transactions "Checking" --cleared cleared,uncleared --limit 50',
    'ynab accounts transactions <account-id> --month 2026-03 --approved false',
    'ynab accounts transactions <account-id> --last-knowledge 1234',
  ]);
  transactions.action(
    withErrorHandling(async (account: string, options: TransactionListOptions) => {
      outputJson(await listAccountTransactions({ ...options, account }));
    })
  );

  const reconcile = cmd
    .command('reconcile')
    .description(ACCOUNT_HELP.reconcile)
    .argument('<account>', HELP.account)
    .addOption(amountOption(ACCOUNT_HELP.statementBalance, '--balance <amount>').makeOptionMandatory())
    .option('--adjust', ACCOUNT_HELP.adjust);
  addOptions(reconcile, budgetOption(), dryRunOption());
  addExamples(
    reconcile,
    [
      'ynab accounts reconcile "Checking" --balance 1144.79 --dry-run',
      'ynab accounts reconcile "Checking" --balance 1144.79',
      'ynab accounts reconcile <account-id> --balance -2965.38',
      'ynab accounts reconcile "Checking" --balance 1100 --adjust --dry-run',
    ],
    ACCOUNT_HELP.reconcileNote
  );
  reconcile.action(
    withErrorHandling(async (account: string, options: Omit<AccountReconcileOptions, 'account'>) => {
      outputJson(await reconcileAccount({ ...options, account }));
    })
  );

  return cmd;
}
