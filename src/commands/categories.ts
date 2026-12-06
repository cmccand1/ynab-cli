import { Command, Option } from 'commander';
import { client } from '../lib/api-client.js';
import { outputJson } from '../lib/output.js';
import { YnabCliError } from '../lib/errors.js';
import { amountToMilliunits, applyFieldSelection } from '../lib/utils.js';
import {
  GOAL_FREQUENCIES,
  GOAL_MODES,
  hideUnsupported,
  updateCategory,
  type CategoryUpdateOptions,
} from '../lib/category-goals.js';
import { withErrorHandling, parseNumberOption, parseIntegerOption } from '../lib/command-utils.js';
import { parseDate } from '../lib/dates.js';
import type { CommandOptions } from '../types/index.js';

export function createCategoriesCommand(): Command {
  const cmd = new Command('categories').description('Category operations');

  cmd
    .command('list')
    .description('List all categories')
    .option('-b, --budget <id>', 'Budget ID')
    .option('--last-knowledge <number>', 'Last server knowledge for delta requests. When used, output includes server_knowledge.', parseIntegerOption)
    .action(
      withErrorHandling(
        async (options: { budget?: string; lastKnowledge?: number } & CommandOptions) => {
          const result = await client.getCategories(options.budget, options.lastKnowledge);
          if (options.lastKnowledge !== undefined) {
            outputJson({
              category_groups: result?.category_groups,
              server_knowledge: result?.server_knowledge,
            });
          } else {
            outputJson(result?.category_groups);
          }
        }
      )
    );

  cmd
    .command('view')
    .description('View category details')
    .argument('<id>', 'Category ID')
    .option('-b, --budget <id>', 'Budget ID')
    .action(
      withErrorHandling(async (id: string, options: CommandOptions) => {
        const category = await client.getCategory(id, options.budget);
        outputJson(category);
      })
    );

  cmd
    .command('create')
    .description(
      'Create a category in an existing group. Fails if a category with the same name already exists ' +
        'in that group.\n\n' +
        'Example:\n  ynab categories create --name "Claude - 13th" --group "Subscriptions (Monthly)" --note "Claude Pro, Apple Card"'
    )
    .requiredOption('--name <name>', 'Category name')
    .requiredOption('--group <name-or-id>', 'Category group name or ID')
    .option('--note <note>', 'Category note')
    .option('-b, --budget <id>', 'Budget ID')
    .action(
      withErrorHandling(
        async (options: { name: string; group: string; note?: string } & CommandOptions) => {
          const { category_groups } = await client.getCategories(options.budget);
          const group = category_groups.find(
            (g) => !g.deleted && (g.id === options.group || g.name === options.group)
          );
          if (!group) {
            throw new YnabCliError(
              `Category group "${options.group}" not found. Run "ynab categories list" for names.`,
              404
            );
          }
          const existing = group.categories.find((c) => !c.deleted && c.name === options.name.trim());
          if (existing) {
            throw new YnabCliError(
              `Category "${existing.name}" already exists in "${group.name}" (id ${existing.id})`,
              409
            );
          }
          const category = await client.createCategory(
            {
              category: {
                name: options.name.trim(),
                category_group_id: group.id,
                ...(options.note !== undefined ? { note: options.note } : {}),
              },
            },
            options.budget
          );
          outputJson(category);
        }
      )
    );

  cmd
    .command('create-group')
    .description(
      'Create a category group. Fails if a group with the same name already exists. ' +
        'Add categories to it with "ynab categories create --group <name>".\n\n' +
        'Example:\n  ynab categories create-group --name "Pets"'
    )
    .requiredOption('--name <name>', 'Category group name')
    .option('-b, --budget <id>', 'Budget ID')
    .action(
      withErrorHandling(async (options: { name: string } & CommandOptions) => {
        const name = options.name.trim();
        if (name === '') {
          throw new YnabCliError('Category group name cannot be empty or whitespace', 400);
        }
        const { category_groups } = await client.getCategories(options.budget);
        const existing = category_groups.find((g) => !g.deleted && g.name === name);
        if (existing) {
          throw new YnabCliError(`Category group "${existing.name}" already exists (id ${existing.id})`, 409);
        }
        const group = await client.createCategoryGroup({ category_group: { name } }, options.budget);
        outputJson(group);
      })
    );

  cmd
    .command('update')
    .description('Update a category\'s name, note, group, or goal (target)')
    .argument('<id>', 'Category ID')
    .option('--name <name>', 'New category name')
    .option('--note <note>', 'Category note (use empty string to clear)')
    .option('--category-group-id <id>', 'Move to a different category group')
    .option(
      '--goal-target <amount>',
      'Goal target amount in dollars, > 0. On a category with no goal, YNAB creates a monthly "Needed for Spending" goal',
      parseNumberOption
    )
    .addOption(
      new Option('--goal-frequency <frequency>', 'Make the goal a "Needed for Spending" target that repeats; replaces the current goal')
        .choices(GOAL_FREQUENCIES)
    )
    .option('--goal-target-date <date>', 'Next due date (YYYY-MM-DD) for monthly/yearly goals, or the target date; "" removes it')
    .addOption(
      new Option('--goal-mode <mode>', 'NEED goals: set-aside (assign the full amount) or refill (top up to the amount)').choices(
        GOAL_MODES
      )
    )
    .option('--clear-goal', 'Remove the goal (no-op if the category has none)')
    .option('--replace-goal', 'Allow --goal-frequency to replace an "every N months/years" goal the API cannot recreate')
    .option('--dry-run', 'Print the request that would be sent and the current goal; write nothing')
    .option('-b, --budget <id>', 'Budget ID')
    .addHelpText(
      'after',
      `
Goals: the YNAB API can create or replace a "Needed for Spending" (NEED) target that repeats
monthly, weekly or yearly, set its amount, next due date and set-aside/refill mode, or remove it.
It cannot set other target types, "every N months" cadences, a weekly due weekday, or hide a
category. Do those in the YNAB app. After a goal change the CLI checks YNAB's response and
exits 1 if the change was not applied.

Examples:
  ynab categories update <id> --goal-target 15.99 --goal-frequency monthly --goal-target-date 2026-12-13
  ynab categories update <id> --goal-frequency yearly --goal-target-date 2027-03-01
  ynab categories update <id> --goal-target-date 2026-12-20        # move the due day
  ynab categories update <id> --goal-target 21.48                  # change the amount
  ynab categories update <id> --clear-goal
  ynab categories update <id> --goal-target 50 --dry-run
  ynab categories update <id> --name "iCloud - 2nd" --note "200 GB, Apple Card"`
    )
    .action(
      withErrorHandling(async (id: string, options: CategoryUpdateOptions & { budget?: string } & CommandOptions) => {
        outputJson(await updateCategory(id, options, options.budget));
      })
    );

  for (const verb of ['hide', 'unhide'] as const) {
    cmd
      .command(verb)
      .description(`Not supported by the YNAB API: always fails with instructions to ${verb} in the YNAB app`)
      .argument('<id>', 'Category ID')
      .option('-b, --budget <id>', 'Budget ID')
      .action(
        withErrorHandling(async () => {
          throw new YnabCliError(hideUnsupported(verb), 501);
        })
      );
  }

  cmd
    .command('budget')
    .description('Set category budgeted amount for a month (overrides existing amount)')
    .argument('<id>', 'Category ID')
    .requiredOption('--month <month>', 'Budget month (e.g., 2025-07-01)')
    .requiredOption('--amount <amount>', 'Total budgeted amount to set (e.g., 100.50)', parseNumberOption)
    .option('-b, --budget <id>', 'Budget ID')
    .action(
      withErrorHandling(
        async (
          id: string,
          options: {
            month: string;
            amount: number;
            budget?: string;
          } & CommandOptions
        ) => {
          const milliunits = amountToMilliunits(options.amount);
          const category = await client.updateMonthCategory(
            parseDate(options.month),
            id,
            { category: { budgeted: milliunits } },
            options.budget
          );
          outputJson(category);
        }
      )
    );

  cmd
    .command('transactions')
    .description('List transactions for category')
    .argument('<id>', 'Category ID')
    .option('-b, --budget <id>', 'Budget ID')
    .option('--since <date>', 'Filter transactions since date')
    .option('--type <type>', 'Filter by transaction type: uncategorized or unapproved')
    .option('--last-knowledge <number>', 'Last server knowledge for delta requests. When used, output includes server_knowledge.', parseIntegerOption)
    .option(
      '--fields <fields>',
      'Comma-separated list of fields to include (e.g., id,date,amount,memo)'
    )
    .action(
      withErrorHandling(
        async (
          id: string,
          options: {
            budget?: string;
            since?: string;
            type?: string;
            lastKnowledge?: number;
            fields?: string;
          } & CommandOptions
        ) => {
          const result = await client.getTransactionsByCategory(id, {
            budgetId: options.budget,
            sinceDate: options.since ? parseDate(options.since) : undefined,
            type: options.type,
            lastKnowledgeOfServer: options.lastKnowledge,
          });
          const transactions = applyFieldSelection(result?.transactions || [], options.fields);

          if (options.lastKnowledge !== undefined) {
            outputJson({ transactions, server_knowledge: result?.server_knowledge });
          } else {
            outputJson(transactions);
          }
        }
      )
    );

  return cmd;
}
