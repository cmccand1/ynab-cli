import type * as ynab from 'ynab';
import { client } from '../api-client.js';
import {
  buildGoalPatch,
  checkGoalInput,
  describeGoal,
  hasGoalOptions,
  verifyGoalApplied,
  type CategoryPatch,
  type GoalOptions,
} from '../category-goals.js';
import { parseMonth } from '../dates.js';
import { dryRunResult, planRequest } from '../dry-run.js';
import { YnabCliError } from '../errors.js';
import { onlyActive, shapeItem, shapeList, validateListOptions, type ListOutputOptions } from '../list.js';
import { CLEAR_WITH_EMPTY } from '../option-help.js';
import { isId, resolveCategoryGroupId, resolveCategoryId } from '../resolve.js';
import { listTransactions, type TransactionListOptions } from './transaction-list.js';
import { toMilliunits } from './write-fields.js';

type Group = ynab.CategoryGroupWithCategories;

/** YNAB's limit on a category group name (SaveCategoryGroup in the API). */
const GROUP_NAME_MAX = 50;

/** Wording shared by this resource's CLI flags and MCP parameters. */
export const CATEGORY_HELP = {
  flat:
    'Return one row per category instead of one per group; ' +
    'each row carries category_group_id and category_group_name',
  viewMonth:
    'Show the amounts (budgeted, activity, balance) of this budget month (YYYY-MM, or "current") ' +
    'instead of the current month',
  createName: 'Category name',
  createGroup: 'Category group to create the category in (ID or exact name)',
  createNote: 'Category note',
  groupName: `Category group name (at most ${GROUP_NAME_MAX} characters)`,
  newGroupName: `New category group name (at most ${GROUP_NAME_MAX} characters)`,
  name: 'New category name',
  note: `Category note; ${CLEAR_WITH_EMPTY}`,
  moveToGroup: 'Move the category to this category group (ID or exact name)',
  goalTarget:
    'Goal target in currency units, greater than 0 (0 only for a credit card\'s "Pay Off Balance by Date" target). ' +
    'On a category with no goal, YNAB creates a monthly "Needed for Spending" goal',
  goalFrequency:
    'Make the goal a "Needed for Spending" goal that repeats at this frequency, replacing the current goal. ' +
    'Yearly needs a goal target date; weekly cannot take one',
  goalTargetDate:
    'Date a monthly or yearly goal is next due, or the target date of another goal (YYYY-MM-DD); pass "" to remove it',
  createGoalTargetDate:
    'Date a monthly or yearly goal is next due (YYYY-MM-DD); yearly goals need one, weekly goals cannot take one',
  goalMode:
    'For "Needed for Spending" goals: set-aside asks for the full target every period, ' +
    'refill only tops the balance up to the target',
  clearGoal: 'Remove the goal. Nothing is written if the category has none',
  replaceGoal:
    'Let a goal frequency replace an "every N months" or "every N years" goal, which the API cannot recreate',
  budgetMonth: 'Budget month to assign in (YYYY-MM, or "current")',
  budgetAmount:
    'Total assigned to the category for the month, in currency units. ' +
    'It replaces the current amount; it is not added to it',
} as const;

export interface CategoryListOptions extends ListOutputOptions {
  budget?: string;
  active?: boolean;
  /** One row per category instead of one per group */
  flat?: boolean;
}

export async function listCategories(o: CategoryListOptions) {
  validateListOptions(o);
  const result = await client.getCategories(o.budget, o.lastKnowledge);
  let groups: Group[] = result.category_groups;
  if (o.active) {
    groups = onlyActive(groups, true, (g) => g.hidden).map((g) => ({
      ...g,
      categories: onlyActive(g.categories, true, (c) => c.hidden),
    }));
  }
  if (o.flat) {
    const categories = groups.flatMap((g) =>
      g.categories.map((c) => ({ ...c, category_group_name: c.category_group_name ?? g.name }))
    );
    return shapeList('categories', categories, result.server_knowledge, o);
  }
  return shapeList('category_groups', groups, result.server_knowledge, o);
}

export async function viewCategory(o: { category: string; month?: string; budget?: string; fields?: string }) {
  validateListOptions({ fields: o.fields });
  const month = o.month !== undefined ? parseMonth(o.month) : undefined;
  const id = await resolveCategoryId(o.category, o.budget);
  const category =
    month !== undefined ? await client.getMonthCategory(month, id, o.budget) : await client.getCategory(id, o.budget);
  return shapeItem(category, o.fields);
}

function cleanName(name: string, what: string): string {
  const trimmed = typeof name === 'string' ? name.trim() : '';
  if (trimmed === '') {
    throw new YnabCliError(`${what} name cannot be empty.`, 400);
  }
  return trimmed;
}

function cleanGroupName(name: string): string {
  const cleaned = cleanName(name, 'Category group');
  if (cleaned.length > GROUP_NAME_MAX) {
    throw new YnabCliError(
      `Category group name is ${cleaned.length} characters long; YNAB allows at most ${GROUP_NAME_MAX}.`,
      400
    );
  }
  return cleaned;
}

/** A group reference that is blank can be refused before the category list is fetched. */
function requireGroup(value: string): string {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if (trimmed === '') {
    throw new YnabCliError('The category group cannot be empty.', 400, {
      hint: 'Pass an ID or an exact name. Run "ynab categories list" to see them.',
    });
  }
  return trimmed;
}

/**
 * Find a group (ID or name) in a category list that is already loaded, so a command that
 * needs the list anyway does not fetch it twice. The one live group with exactly this name
 * is taken here; anything less clear-cut goes to the shared resolver for its matching rules
 * and its errors.
 */
async function findGroup(groups: Group[], wanted: string, budget?: string): Promise<Group> {
  const live = groups.filter((g) => !g.deleted);
  const exact = isId(wanted) ? [] : live.filter((g) => g.name.trim() === wanted);
  const id = exact.length === 1 ? exact[0].id : await resolveCategoryGroupId(wanted, budget);
  const group = live.find((g) => g.id.toLowerCase() === id.toLowerCase());
  if (!group) {
    throw new YnabCliError(`No category group has the ID ${id}.`, 404, {
      hint: 'Run "ynab categories list --fields id,name" for group names and IDs.',
    });
  }
  return group;
}

/** Names are looked up ignoring case and outer spaces, so that is how two names are the same. */
const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Group names are how groups are referred to, so two live groups may not share one. */
function refuseDuplicateGroupName(groups: Group[], name: string, exceptId?: string): void {
  const existing = groups.find((g) => !g.deleted && sameName(g.name, name) && g.id !== exceptId);
  if (existing) {
    throw new YnabCliError(`A category group named "${existing.name}" already exists (ID ${existing.id}).`, 409, {
      hint: 'Pick another name, or use the existing group.',
    });
  }
}

export interface CategoryCreateOptions extends Omit<GoalOptions, 'clearGoal' | 'replaceGoal'> {
  name: string;
  /** Category group ID or name */
  group: string;
  note?: string;
  budget?: string;
  dryRun?: boolean;
}

/** A category that does not exist yet, as the goal checks see it: no goal. */
const newCategory = (groupName: string) => ({
  goal_type: null,
  goal_cadence: null,
  goal_cadence_frequency: null,
  goal_target: null,
  goal_target_date: null,
  goal_needs_whole_amount: null,
  goal_day: null,
  category_group_name: groupName,
  internal: false,
});

export async function createCategory(o: CategoryCreateOptions) {
  const name = cleanName(o.name, 'Category');
  const note = o.note?.trim();
  const wantedGroup = requireGroup(o.group);
  const goalInput: GoalOptions = {
    goalTarget: o.goalTarget,
    goalFrequency: o.goalFrequency,
    goalTargetDate: o.goalTargetDate,
    goalMode: o.goalMode,
  };
  // A new category has no goal, so its goal input is judged in full before the first request
  checkGoalInput(goalInput, true);

  const { category_groups } = await client.getCategories(o.budget);
  const group = await findGroup(category_groups, wantedGroup, o.budget);
  const existing = group.categories.find((c) => !c.deleted && sameName(c.name, name));
  if (existing) {
    throw new YnabCliError(
      `A category named "${existing.name}" already exists in "${group.name}" (ID ${existing.id}).`,
      409,
      { hint: `Pick another name, or use the existing category: ynab categories view ${existing.id}` }
    );
  }

  const goal = hasGoalOptions(goalInput) ? buildGoalPatch(newCategory(group.name), goalInput) : {};
  const body = { category: { name, category_group_id: group.id, ...(note ? { note } : {}), ...goal } };
  if (o.dryRun) {
    return dryRunResult([await planRequest('POST', '/categories', body, o.budget)]);
  }
  const result = await client.createCategory(body, o.budget);
  const problems = verifyGoalApplied(goal, result);
  if (problems.length > 0) {
    throw new YnabCliError(
      `YNAB created category ${result.id} but did not apply its goal (${problems.join('; ')}).`,
      502,
      {
        hint:
          'Do not create it again. Set the goal on the new category: ' +
          `ynab categories update ${result.id} --goal-target <amount> (see "ynab categories update --help").`,
      }
    );
  }
  return result;
}

export async function createCategoryGroup(o: { name: string; budget?: string; dryRun?: boolean }) {
  const name = cleanGroupName(o.name);
  const { category_groups } = await client.getCategories(o.budget);
  refuseDuplicateGroupName(category_groups, name);

  const body = { category_group: { name } };
  if (o.dryRun) {
    return dryRunResult([await planRequest('POST', '/category_groups', body, o.budget)]);
  }
  return client.createCategoryGroup(body, o.budget);
}

export interface CategoryGroupUpdateOptions {
  /** Category group ID or name */
  group: string;
  /** The new name */
  name: string;
  budget?: string;
  dryRun?: boolean;
}

export async function updateCategoryGroup(o: CategoryGroupUpdateOptions) {
  const name = cleanGroupName(o.name);
  const wantedGroup = requireGroup(o.group);
  const { category_groups } = await client.getCategories(o.budget);
  const group = await findGroup(category_groups, wantedGroup, o.budget);
  refuseDuplicateGroupName(category_groups, name, group.id);

  const body = { category_group: { name } };
  if (o.dryRun) {
    return dryRunResult([await planRequest('PATCH', `/category_groups/${group.id}`, body, o.budget)]);
  }
  return client.updateCategoryGroup(group.id, body, o.budget);
}

export interface CategoryUpdateOptions extends GoalOptions {
  /** Category ID or name */
  category: string;
  name?: string;
  /** "" clears the note */
  note?: string;
  /** Category group (ID or name) to move the category to */
  group?: string;
  budget?: string;
  dryRun?: boolean;
}

/**
 * Update a category. Goal changes are validated against the current goal before writing and
 * checked against YNAB's response after, because YNAB answers 200 for a field it ignored.
 */
export async function updateCategory(o: CategoryUpdateOptions) {
  const fields: CategoryPatch = {};
  if (o.name !== undefined) fields.name = cleanName(o.name, 'Category');
  if (o.note !== undefined) fields.note = o.note.trim() || null;
  const wantedGroup = o.group !== undefined ? requireGroup(o.group) : undefined;
  checkGoalInput(o);

  const changesGoal = hasGoalOptions(o);
  if (Object.keys(fields).length === 0 && wantedGroup === undefined && !changesGoal) {
    throw new YnabCliError('Nothing to update.', 400, {
      hint:
        'Pass at least one of --name, --note, --group, --goal-target, --goal-target-date, --goal-frequency, ' +
        '--goal-mode, --clear-goal. Example: ynab categories update <category> --name "Groceries"',
    });
  }

  const id = await resolveCategoryId(o.category, o.budget);
  if (wantedGroup !== undefined) fields.category_group_id = await resolveCategoryGroupId(wantedGroup, o.budget);

  const current = changesGoal ? await client.getCategory(id, o.budget) : undefined;
  const goal = current ? buildGoalPatch(current, o) : {};
  const body = { category: { ...fields, ...goal } };
  const context = current ? { current_goal: describeGoal(current) } : {};

  if (Object.keys(body.category).length === 0) {
    // Clearing the goal of a category that has none: nothing to send, and safe to repeat
    return o.dryRun ? dryRunResult([], context) : current;
  }
  if (o.dryRun) {
    return dryRunResult([await planRequest('PATCH', `/categories/${id}`, body, o.budget)], context);
  }

  const result = await client.updateCategory(id, body, o.budget);
  const problems = verifyGoalApplied(goal, result);
  if (problems.length > 0) {
    // One request carried everything, so the caller needs to know what did go through
    const alsoSent = Object.keys(fields).length > 0;
    throw new YnabCliError(
      `YNAB accepted the request but did not apply the goal change (${problems.join('; ')}).`,
      502,
      {
        hint:
          (alsoSent ? 'The name, note or group change sent with it was accepted. ' : '') +
          `Running it again is safe. Check the category in the YNAB app, or run: ynab categories view ${id}`,
      }
    );
  }
  return result;
}

/** `categories hide` and `categories unhide` exist to say this: the category PATCH has no `hidden` field. */
export function refuseHide(verb: 'hide' | 'unhide'): never {
  const inApp = verb === 'hide' ? 'Hide' : 'Unhide';
  throw new YnabCliError(`The YNAB API cannot ${verb} a category: a category update has no "hidden" field.`, 501, {
    hint:
      `${inApp} it in the YNAB app (open the category and choose ${inApp}). ` +
      '"ynab categories list --active" leaves hidden categories out.',
  });
}

export interface CategoryBudgetOptions {
  /** Category ID or name */
  category: string;
  month: string;
  /** The total assigned for the month, in currency units */
  amount: number;
  budget?: string;
  dryRun?: boolean;
}

/** Set the amount assigned to a category in one month. */
export async function budgetCategory(o: CategoryBudgetOptions) {
  if (typeof o.month !== 'string') {
    throw new YnabCliError('A month is required.', 400, { hint: 'Pass YYYY-MM, or "current".' });
  }
  const month = parseMonth(o.month);
  const body = { category: { budgeted: toMilliunits(o.amount, 'Amount') } };
  const id = await resolveCategoryId(o.category, o.budget);

  if (o.dryRun) {
    return dryRunResult([await planRequest('PATCH', `/months/${month}/categories/${id}`, body, o.budget)]);
  }
  return client.updateMonthCategory(month, id, body, o.budget);
}

export async function listCategoryTransactions(o: TransactionListOptions & { category: string }) {
  return listTransactions(o);
}
