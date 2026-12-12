import { Command } from 'commander';
import { withErrorHandling } from '../lib/command-utils.js';
import type { ListOutputOptions } from '../lib/list.js';
import { MONTH_HELP, listMonthTransactions, listMonths, viewMonth } from '../lib/operations/months.js';
import type { TransactionListOptions } from '../lib/operations/transaction-list.js';
import { HELP } from '../lib/option-help.js';
import {
  activeOption,
  addExamples,
  addListOutputOptions,
  addOptions,
  addTransactionFilterOptions,
  budgetOption,
  fieldsOption,
} from '../lib/options.js';
import { outputJson } from '../lib/output.js';

export function createMonthsCommand(): Command {
  const cmd = new Command('months').description(MONTH_HELP.group);

  const list = cmd.command('list').description(MONTH_HELP.list);
  addOptions(list, budgetOption(), activeOption());
  addListOutputOptions(list);
  addExamples(list, [
    'ynab months list --fields month,income,budgeted,activity,to_be_budgeted',
    'ynab months list --limit 3',
    'ynab months list --last-knowledge 1234',
  ]);
  list.action(
    withErrorHandling(async (options: { budget?: string; active?: boolean } & ListOutputOptions) => {
      outputJson(await listMonths(options));
    })
  );

  const view = cmd.command('view').description(MONTH_HELP.view).argument('<month>', HELP.month);
  addOptions(view, budgetOption(), fieldsOption());
  addExamples(view, [
    'ynab months view current',
    'ynab months view 2026-03',
    'ynab months view 2026-03 --fields month,to_be_budgeted,age_of_money',
  ]);
  view.action(
    withErrorHandling(async (month: string, options: { budget?: string; fields?: string }) => {
      outputJson(await viewMonth({ ...options, month }));
    })
  );

  const transactions = cmd
    .command('transactions')
    .description(MONTH_HELP.transactions)
    .argument('<month>', HELP.month);
  addOptions(transactions, budgetOption());
  addTransactionFilterOptions(transactions, { omit: ['month'] });
  addListOutputOptions(transactions);
  addExamples(transactions, [
    'ynab months transactions current --type unapproved',
    'ynab months transactions 2026-03 --category "Dining Out" --fields id,date,amount,payee_name',
  ]);
  transactions.action(
    withErrorHandling(async (month: string, options: TransactionListOptions) => {
      outputJson(await listMonthTransactions({ ...options, month }));
    })
  );

  return cmd;
}
