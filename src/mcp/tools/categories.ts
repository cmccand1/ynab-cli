import { z } from 'zod/v3';
import { GOAL_FREQUENCIES, GOAL_MODES } from '../../lib/category-goals.js';
import { HELP } from '../../lib/option-help.js';
import {
  CATEGORY_HELP,
  budgetCategory,
  createCategory,
  createCategoryGroup,
  listCategories,
  listCategoryTransactions,
  updateCategory,
  updateCategoryGroup,
  viewCategory,
} from '../../lib/operations/categories.js';
import { activeParam, budgetParam, dryRunParam, fieldsParam, listParams, transactionFilterParams } from '../params.js';
import type { ToolDefinition } from '../registry.js';

export const categoryTools: ToolDefinition[] = [
  {
    name: 'list_categories',
    cli: 'categories list',
    description:
      'List category groups, each with its categories in a "categories" array (amounts are for the ' +
      'current month). With flat, list the categories themselves; fields and limit then apply to the categories',
    params: {
      ...budgetParam,
      ...activeParam,
      flat: z.boolean().optional().describe(CATEGORY_HELP.flat),
      ...listParams(),
    },
    run: listCategories,
  },
  {
    name: 'get_category',
    cli: 'categories view',
    description:
      'Show one category. Its amounts (budgeted, activity, balance) are for the current month unless a month is given',
    params: {
      category: z.string().describe(HELP.category),
      month: z.string().optional().describe(CATEGORY_HELP.viewMonth),
      ...budgetParam,
      ...fieldsParam,
    },
    run: viewCategory,
  },
  {
    name: 'create_category',
    cli: 'categories create',
    description:
      'Create a category in an existing category group, optionally with a goal. Fails if the group already has ' +
      'a category with that name, and (statusCode 502) if YNAB creates the category without its goal',
    params: {
      name: z.string().describe(CATEGORY_HELP.createName),
      group: z.string().describe(CATEGORY_HELP.createGroup),
      note: z.string().optional().describe(CATEGORY_HELP.createNote),
      goalTarget: z.number().optional().describe(CATEGORY_HELP.goalTarget),
      goalFrequency: z.enum(GOAL_FREQUENCIES).optional().describe(CATEGORY_HELP.goalFrequency),
      goalTargetDate: z.string().optional().describe(CATEGORY_HELP.createGoalTargetDate),
      goalMode: z.enum(GOAL_MODES).optional().describe(CATEGORY_HELP.goalMode),
      ...budgetParam,
      ...dryRunParam,
    },
    run: createCategory,
  },
  {
    name: 'create_category_group',
    cli: 'categories create-group',
    description: 'Create a category group. Fails if a group with that name already exists',
    params: { name: z.string().describe(CATEGORY_HELP.groupName), ...budgetParam, ...dryRunParam },
    run: createCategoryGroup,
  },
  {
    name: 'update_category_group',
    cli: 'categories update-group',
    description: 'Rename a category group. Fails if another group already has the new name',
    params: {
      group: z.string().describe(HELP.categoryGroup),
      name: z.string().describe(CATEGORY_HELP.newGroupName),
      ...budgetParam,
      ...dryRunParam,
    },
    run: updateCategoryGroup,
  },
  {
    name: 'update_category',
    cli: 'categories update',
    description:
      'Rename a category, change its note, move it to another group, or set, reshape or remove its goal (target). ' +
      'Goals: the YNAB API can create or replace a "Needed for Spending" goal that repeats monthly, weekly or yearly, ' +
      'set its target, next due date and mode, or remove it. It cannot set other goal types, "every N months" ' +
      'cadences, the weekday of a weekly goal, or hide a category. Fails (statusCode 502) if YNAB does not ' +
      'apply a goal change',
    params: {
      category: z.string().describe(HELP.category),
      name: z.string().optional().describe(CATEGORY_HELP.name),
      note: z.string().optional().describe(CATEGORY_HELP.note),
      group: z.string().optional().describe(CATEGORY_HELP.moveToGroup),
      goalTarget: z.number().optional().describe(CATEGORY_HELP.goalTarget),
      goalFrequency: z.enum(GOAL_FREQUENCIES).optional().describe(CATEGORY_HELP.goalFrequency),
      goalTargetDate: z.string().optional().describe(CATEGORY_HELP.goalTargetDate),
      goalMode: z.enum(GOAL_MODES).optional().describe(CATEGORY_HELP.goalMode),
      clearGoal: z.boolean().optional().describe(CATEGORY_HELP.clearGoal),
      replaceGoal: z.boolean().optional().describe(CATEGORY_HELP.replaceGoal),
      ...budgetParam,
      ...dryRunParam,
    },
    run: updateCategory,
  },
  {
    name: 'update_month_category',
    cli: 'categories budget',
    description:
      'Set the amount assigned to a category in one month. ' +
      'The amount is the new total for that month in currency units, not a change to it',
    params: {
      category: z.string().describe(HELP.category),
      month: z.string().describe(CATEGORY_HELP.budgetMonth),
      amount: z.number().describe(CATEGORY_HELP.budgetAmount),
      ...budgetParam,
      ...dryRunParam,
    },
    run: budgetCategory,
  },
  {
    name: 'list_transactions_by_category',
    cli: 'categories transactions',
    description: 'List the transactions of one category',
    params: {
      category: z.string().describe(HELP.category),
      ...budgetParam,
      ...transactionFilterParams({ omit: ['category'] }),
      ...listParams(),
    },
    run: listCategoryTransactions,
  },
];
