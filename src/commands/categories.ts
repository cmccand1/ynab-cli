import { Command, Option } from 'commander';
import { GOAL_FREQUENCIES, GOAL_MODES } from '../lib/category-goals.js';
import { withErrorHandling } from '../lib/command-utils.js';
import { HELP } from '../lib/option-help.js';
import {
  activeOption,
  addExamples,
  addListOutputOptions,
  addOptions,
  addTransactionFilterOptions,
  amountOption,
  budgetOption,
  dateOption,
  deprecatedOption,
  dryRunOption,
  fieldsOption,
  pick,
} from '../lib/options.js';
import {
  CATEGORY_HELP,
  budgetCategory,
  createCategory,
  createCategoryGroup,
  listCategories,
  listCategoryTransactions,
  refuseHide,
  updateCategory,
  updateCategoryGroup,
  viewCategory,
  type CategoryBudgetOptions,
  type CategoryCreateOptions,
  type CategoryGroupUpdateOptions,
  type CategoryListOptions,
  type CategoryUpdateOptions,
} from '../lib/operations/categories.js';
import type { TransactionListOptions } from '../lib/operations/transaction-list.js';
import { outputJson } from '../lib/output.js';

export function createCategoriesCommand(): Command {
  const cmd = new Command('categories').description(
    'List, create, rename and move categories and category groups, set goals, and assign money to a category'
  );

  const list = cmd
    .command('list')
    .description(
      'List category groups, each with its categories in a "categories" array (amounts are for the ' +
        'current month). With --flat, list the categories themselves'
    );
  addOptions(list, budgetOption(), activeOption(), new Option('--flat', CATEGORY_HELP.flat));
  addListOutputOptions(list);
  addExamples(
    list,
    [
      'ynab categories list --active',
      'ynab categories list --active --flat --fields id,name,category_group_name,balance',
      'ynab categories list --fields id,name',
      'ynab categories list --flat --last-knowledge 1234',
    ],
    '--fields and --limit apply to the groups, or to the categories with --flat.'
  );
  list.action(
    withErrorHandling(async (options: CategoryListOptions) => {
      outputJson(await listCategories(options));
    })
  );

  const view = cmd
    .command('view')
    .description(
      'Show one category. Its amounts (budgeted, activity, balance) are for the current month unless --month is given'
    )
    .argument('<category>', HELP.category)
    .option('--month <month>', CATEGORY_HELP.viewMonth);
  addOptions(view, budgetOption(), fieldsOption());
  addExamples(view, [
    'ynab categories view "Groceries"',
    'ynab categories view "Groceries" --month 2026-03 --fields name,budgeted,activity,balance',
    'ynab categories view <category-id> --fields id,name,goal_type,goal_target,goal_target_date',
  ]);
  view.action(
    withErrorHandling(async (category: string, options: { month?: string; budget?: string; fields?: string }) => {
      outputJson(await viewCategory({ ...options, category }));
    })
  );

  const create = cmd
    .command('create')
    .description(
      'Create a category in an existing category group, optionally with a goal. Fails if the group already has a category with that name'
    )
    .requiredOption('--name <name>', CATEGORY_HELP.createName)
    .requiredOption('--group <id-or-name>', CATEGORY_HELP.createGroup)
    .option('--note <note>', CATEGORY_HELP.createNote);
  addOptions(
    create,
    amountOption(CATEGORY_HELP.goalTarget, '--goal-target <amount>'),
    new Option('--goal-frequency <frequency>', CATEGORY_HELP.goalFrequency).choices([...GOAL_FREQUENCIES]),
    dateOption(CATEGORY_HELP.createGoalTargetDate, '--goal-target-date <date>'),
    new Option('--goal-mode <mode>', CATEGORY_HELP.goalMode).choices([...GOAL_MODES]),
    budgetOption(),
    dryRunOption()
  );
  addExamples(
    create,
    [
      'ynab categories create --name "Streaming" --group "Subscriptions"',
      'ynab categories create --name "Streaming" --group <group-id> --note "Shared family plan"',
      'ynab categories create --name "Car Insurance" --group Bills --goal-target 600 --goal-frequency yearly --goal-target-date 2027-01-15',
      'ynab categories create --name "Streaming" --group "Subscriptions" --goal-target 15.99 --dry-run',
    ],
    'Returns the category. A goal is checked after the write: if YNAB created the category without\n' +
      'it, the command fails (statusCode 502) and names the new category ID.'
  );
  create.action(
    withErrorHandling(async (options: CategoryCreateOptions) => {
      outputJson(await createCategory(options));
    })
  );

  const createGroup = cmd
    .command('create-group')
    .description('Create a category group. Fails if a group with that name already exists')
    .requiredOption('--name <name>', CATEGORY_HELP.groupName);
  addOptions(createGroup, budgetOption(), dryRunOption());
  addExamples(
    createGroup,
    ['ynab categories create-group --name "Pets"', 'ynab categories create-group --name "Pets" --dry-run'],
    'Add categories to the new group with: ynab categories create --name <name> --group <group>'
  );
  createGroup.action(
    withErrorHandling(async (options: { name: string; budget?: string; dryRun?: boolean }) => {
      outputJson(await createCategoryGroup(options));
    })
  );

  const updateGroup = cmd
    .command('update-group')
    .description('Rename a category group. Fails if another group already has the new name')
    .argument('<group>', HELP.categoryGroup)
    .requiredOption('--name <name>', CATEGORY_HELP.newGroupName);
  addOptions(updateGroup, budgetOption(), dryRunOption());
  addExamples(updateGroup, [
    'ynab categories update-group "Pets" --name "Animals"',
    'ynab categories update-group <group-id> --name "Animals" --dry-run',
  ]);
  updateGroup.action(
    withErrorHandling(async (group: string, options: Omit<CategoryGroupUpdateOptions, 'group'>) => {
      outputJson(await updateCategoryGroup({ ...options, group }));
    })
  );

  const update = cmd
    .command('update')
    .description(
      'Rename a category, change its note, move it to another group, or set, reshape or remove its goal (target)'
    )
    .argument('<category>', HELP.category)
    .option('--name <name>', CATEGORY_HELP.name)
    .option('--note <note>', CATEGORY_HELP.note)
    .option('--group <id-or-name>', CATEGORY_HELP.moveToGroup);
  addOptions(
    update,
    deprecatedOption('--category-group-id <id>', '--group'),
    amountOption(CATEGORY_HELP.goalTarget, '--goal-target <amount>'),
    new Option('--goal-frequency <frequency>', CATEGORY_HELP.goalFrequency).choices([...GOAL_FREQUENCIES]),
    dateOption(CATEGORY_HELP.goalTargetDate, '--goal-target-date <date>'),
    new Option('--goal-mode <mode>', CATEGORY_HELP.goalMode).choices([...GOAL_MODES]),
    new Option('--clear-goal', CATEGORY_HELP.clearGoal),
    new Option('--replace-goal', CATEGORY_HELP.replaceGoal),
    budgetOption(),
    dryRunOption()
  );
  addExamples(
    update,
    [
      'ynab categories update "Streaming" --goal-target 15.99 --goal-frequency monthly --goal-target-date 2026-12-13',
      'ynab categories update <category-id> --goal-frequency yearly --goal-target-date 2027-03-01',
      'ynab categories update "Streaming" --goal-target 21.48 --dry-run',
      'ynab categories update "Streaming" --clear-goal',
      'ynab categories update "Streaming" --name "Video" --note "" --group "Subscriptions"',
    ],
    'Goals: the YNAB API can create or replace a "Needed for Spending" goal that repeats monthly, weekly or\n' +
      'yearly, set its target, next due date and mode, or remove it. It cannot set other goal types, "every N\n' +
      'months" cadences or the weekday of a weekly goal: do those in the YNAB app. After a goal change the\n' +
      'command checks YNAB\'s answer and fails (statusCode 502) if the change was not applied.'
  );
  update.action(
    withErrorHandling(
      async (
        category: string,
        { categoryGroupId, ...options }: Omit<CategoryUpdateOptions, 'category'> & { categoryGroupId?: string }
      ) => {
        outputJson(await updateCategory({ ...options, group: pick(options.group, categoryGroupId), category }));
      }
    )
  );

  for (const verb of ['hide', 'unhide'] as const) {
    const unsupported = cmd
      .command(verb)
      .description(`Not supported by the YNAB API: always fails, saying how to ${verb} the category in the YNAB app`)
      .argument('<category>', HELP.category);
    addOptions(unsupported, budgetOption());
    addExamples(
      unsupported,
      [`ynab categories ${verb} "Old Subscription"`, `ynab categories ${verb} <category-id>`],
      'Always exits 1 with statusCode 501 and writes nothing. ' +
        '"ynab categories list --active" leaves hidden categories out.'
    );
    unsupported.action(
      withErrorHandling(async () => {
        refuseHide(verb);
      })
    );
  }

  const budget = cmd
    .command('budget')
    .description(
      'Set the amount assigned to a category in one month. ' +
        'The amount is the new total for that month in currency units, not a change to it'
    )
    .argument('<category>', HELP.category);
  addOptions(
    budget,
    new Option('--month <month>', CATEGORY_HELP.budgetMonth).makeOptionMandatory(),
    amountOption(CATEGORY_HELP.budgetAmount).makeOptionMandatory(),
    budgetOption(),
    dryRunOption()
  );
  addExamples(budget, [
    'ynab categories budget "Groceries" --month current --amount 450',
    'ynab categories budget <category-id> --month 2026-04 --amount 450.50 --dry-run',
    'ynab categories budget "Groceries" --month 2026-04 --amount 0',
  ]);
  budget.action(
    withErrorHandling(async (category: string, options: Omit<CategoryBudgetOptions, 'category'>) => {
      outputJson(await budgetCategory({ ...options, category }));
    })
  );

  const transactions = cmd
    .command('transactions')
    .description('List the transactions of one category')
    .argument('<category>', HELP.category);
  addOptions(transactions, budgetOption());
  addTransactionFilterOptions(transactions, { omit: ['category'] });
  addListOutputOptions(transactions);
  addExamples(transactions, [
    'ynab categories transactions "Groceries" --since 2026-01-01',
    'ynab categories transactions "Groceries" --month current --fields id,date,amount,payee_name',
    'ynab categories transactions <category-id> --approved false --limit 20',
  ]);
  transactions.action(
    withErrorHandling(async (category: string, options: TransactionListOptions) => {
      outputJson(await listCategoryTransactions({ ...options, category }));
    })
  );

  return cmd;
}
