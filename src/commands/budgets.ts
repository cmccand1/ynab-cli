import { Command, Option } from 'commander';
import { withErrorHandling } from '../lib/command-utils.js';
import {
  BUDGET_HELP,
  clearDefaultBudget,
  getDefaultBudget,
  listBudgets,
  setDefaultBudget,
  viewBudget,
  viewBudgetSettings,
} from '../lib/operations/budgets.js';
import {
  addExamples,
  addListOutputOptions,
  addOptions,
  deprecatedOption,
  fieldsOption,
  lastKnowledgeOption,
  pick,
} from '../lib/options.js';
import { outputJson } from '../lib/output.js';

/** `budgets view` and `settings` name the budget as an argument; --budget still works. */
const budgetFlagAlias = () => deprecatedOption('-b, --budget <id-or-name>', 'the [budget] argument');

export function createBudgetsCommand(): Command {
  const cmd = new Command('budgets').description(BUDGET_HELP.group);

  const list = cmd.command('list').description(BUDGET_HELP.list);
  addOptions(list, new Option('--include-accounts', BUDGET_HELP.includeAccounts));
  addListOutputOptions(list, { lastKnowledge: false });
  addExamples(list, ['ynab budgets list --fields id,name,last_modified_on', 'ynab budgets list --include-accounts']);
  list.action(
    withErrorHandling(async (options: { includeAccounts?: boolean; fields?: string; limit?: number }) => {
      outputJson(await listBudgets(options));
    })
  );

  const view = cmd.command('view').description(BUDGET_HELP.view).argument('[budget]', BUDGET_HELP.viewBudget);
  addOptions(view, fieldsOption(), lastKnowledgeOption(), budgetFlagAlias());
  addExamples(
    view,
    [
      'ynab budgets view --fields id,name,currency_format',
      'ynab budgets view "Household" --fields accounts',
      'ynab budgets view --last-knowledge 1234',
    ],
    'With --last-knowledge the result is { budget, server_knowledge }, holding only what changed.'
  );
  view.action(
    withErrorHandling(
      async (budget: string | undefined, options: { budget?: string; fields?: string; lastKnowledge?: number }) => {
        outputJson(await viewBudget({ ...options, budget: pick(budget, options.budget) }));
      }
    )
  );

  const settings = cmd
    .command('settings')
    .description(BUDGET_HELP.settings)
    .argument('[budget]', BUDGET_HELP.viewBudget);
  addOptions(settings, fieldsOption(), budgetFlagAlias());
  addExamples(settings, ['ynab budgets settings', 'ynab budgets settings "Household" --fields currency_format']);
  settings.action(
    withErrorHandling(async (budget: string | undefined, options: { budget?: string; fields?: string }) => {
      outputJson(await viewBudgetSettings({ ...options, budget: pick(budget, options.budget) }));
    })
  );

  const setDefault = cmd
    .command('set-default')
    .description(BUDGET_HELP.setDefault)
    .argument('<budget>', 'Budget ID or exact name');
  addExamples(
    setDefault,
    ['ynab budgets set-default "Household"', 'ynab budgets set-default <budget-id>'],
    'Returns { default_budget: { id, name, source: "config" } }.'
  );
  setDefault.action(
    withErrorHandling(async (budget: string) => {
      outputJson(await setDefaultBudget({ budget }));
    })
  );

  const getDefault = cmd.command('get-default').description(BUDGET_HELP.getDefault);
  addExamples(
    getDefault,
    ['ynab budgets get-default'],
    'Returns { default_budget: { id, source } }, source being "config" or "environment", or\n' +
      '{ default_budget: null } when no default is set.'
  );
  getDefault.action(
    withErrorHandling(async () => {
      outputJson(getDefaultBudget());
    })
  );

  const clearDefault = cmd.command('clear-default').description(BUDGET_HELP.clearDefault);
  addExamples(
    clearDefault,
    ['ynab budgets clear-default'],
    'Returns what get-default would now return: { default_budget: null }, or the YNAB_BUDGET_ID budget.'
  );
  clearDefault.action(
    withErrorHandling(async () => {
      outputJson(clearDefaultBudget());
    })
  );

  return cmd;
}
