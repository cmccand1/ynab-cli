import { Command, Option } from 'commander';
import { withErrorHandling } from '../lib/command-utils.js';
import {
  MONEY_MOVEMENT_HELP,
  listMoneyMovementGroups,
  listMoneyMovements,
  type MoneyMovementListOptions,
} from '../lib/operations/months.js';
import { addExamples, addListOutputOptions, addOptions, budgetOption } from '../lib/options.js';
import { outputJson } from '../lib/output.js';

export function createMoneyMovementsCommand(): Command {
  const cmd = new Command('money-movements').description(MONEY_MOVEMENT_HELP.group);

  const list = cmd.command('list').description(MONEY_MOVEMENT_HELP.list);
  addOptions(list, new Option('--month <month>', MONEY_MOVEMENT_HELP.month), budgetOption());
  addListOutputOptions(list, { lastKnowledge: false });
  addExamples(list, [
    'ynab money-movements list --month current',
    'ynab money-movements list --month 2026-03 --fields from_category_id,to_category_id,amount,moved_at',
  ]);
  list.action(
    withErrorHandling(async (options: MoneyMovementListOptions) => {
      outputJson(await listMoneyMovements(options));
    })
  );

  const groups = cmd.command('groups').description(MONEY_MOVEMENT_HELP.groups);
  addOptions(groups, new Option('--month <month>', MONEY_MOVEMENT_HELP.month), budgetOption());
  addListOutputOptions(groups, { lastKnowledge: false });
  addExamples(groups, ['ynab money-movements groups --month current', 'ynab money-movements groups --limit 10']);
  groups.action(
    withErrorHandling(async (options: MoneyMovementListOptions) => {
      outputJson(await listMoneyMovementGroups(options));
    })
  );

  return cmd;
}
