import type * as ynab from 'ynab';
import { client } from './api-client.js';
import { YnabCliError } from './errors.js';
import { parseDate } from './dates.js';
import { amountToMilliunits } from './utils.js';

// What YNAB's category PATCH can do with goals (API v1.95): create or replace a
// "Needed for Spending" (NEED) target that repeats monthly, weekly or yearly, set its
// amount, next due date and whole-amount mode, or remove it. It cannot set other goal
// types, "every N months" cadences, a weekly due weekday, or hide a category.

export const GOAL_FREQUENCIES = ['monthly', 'weekly', 'yearly'] as const;
export type GoalFrequency = (typeof GOAL_FREQUENCIES)[number];
export const GOAL_MODES = ['set-aside', 'refill'] as const;
export type GoalMode = (typeof GOAL_MODES)[number];

// goal_cadence values YNAB returns for each goal_frequency it accepts
const CADENCE: Record<GoalFrequency, number> = { monthly: 1, weekly: 2, yearly: 13 };

export function hideUnsupported(verb: 'hide' | 'unhide'): string {
  const Verb = verb === 'hide' ? 'Hide' : 'Unhide';
  return (
    `${Verb.replace(/e$/, '')}ing categories is not supported by the YNAB API (the category PATCH has no 'hidden' field). ` +
    `${Verb} it in the YNAB app: open the category and choose ${Verb}.`
  );
}

export interface CategoryUpdateOptions {
  name?: string;
  note?: string;
  categoryGroupId?: string;
  goalTarget?: number;
  goalFrequency?: GoalFrequency;
  /** YYYY-MM-DD, or '' to remove the date */
  goalTargetDate?: string;
  goalMode?: GoalMode;
  clearGoal?: boolean;
  replaceGoal?: boolean;
  dryRun?: boolean;
}

type CurrentCategory = Pick<
  ynab.Category,
  | 'goal_type'
  | 'goal_cadence'
  | 'goal_cadence_frequency'
  | 'goal_target'
  | 'goal_target_date'
  | 'goal_needs_whole_amount'
  | 'goal_day'
  | 'category_group_name'
  | 'internal'
>;

type GoalPatch = NonNullable<ynab.PatchCategoryWrapper['category']>;

const EXAMPLE = 'ynab categories update <id> --goal-target 15.99 --goal-frequency monthly --goal-target-date 2026-12-13';

export function hasGoalOptions(o: CategoryUpdateOptions): boolean {
  return (
    o.goalTarget !== undefined ||
    o.goalFrequency !== undefined ||
    o.goalTargetDate !== undefined ||
    o.goalMode !== undefined ||
    o.clearGoal === true
  );
}

function isMultiPeriod(c: CurrentCategory): boolean {
  const cadence = c.goal_cadence ?? 0;
  const every = c.goal_cadence_frequency ?? 1;
  if (cadence >= 3 && cadence <= 12) return true; // every 2-11 months
  if (cadence === 14) return true; // every 2 years
  return (cadence === 1 || cadence === 2 || cadence === 13) && every > 1;
}

function isCardOrLoan(c: CurrentCategory): boolean {
  return c.internal || c.goal_type === 'DEBT' || c.category_group_name === 'Credit Card Payments';
}

function describeGoal(c: CurrentCategory) {
  return {
    goal_type: c.goal_type ?? null,
    goal_target: c.goal_target ?? null,
    goal_target_date: c.goal_target_date ?? null,
    goal_cadence: c.goal_cadence ?? null,
    goal_cadence_frequency: c.goal_cadence_frequency ?? null,
    goal_needs_whole_amount: c.goal_needs_whole_amount ?? null,
  };
}

/**
 * Validate goal flags against the category's current goal and build the PATCH fields.
 * Throws before any write when YNAB cannot do what was asked.
 */
export function buildGoalPatch(current: CurrentCategory, o: CategoryUpdateOptions): GoalPatch {
  const hasGoal = current.goal_type != null;
  const patch: GoalPatch = {};

  if (o.clearGoal) {
    if (o.goalTarget !== undefined || o.goalFrequency || o.goalTargetDate !== undefined || o.goalMode) {
      throw new YnabCliError('--clear-goal cannot be combined with other goal flags', 400);
    }
    if (hasGoal) patch.goal_target = null;
    return patch;
  }

  if (o.goalTarget !== undefined && o.goalTarget <= 0) {
    throw new YnabCliError(
      `--goal-target must be greater than 0 (got ${o.goalTarget}). To remove a goal use: ynab categories update <id> --clear-goal`,
      400
    );
  }

  const shapesGoal = o.goalFrequency !== undefined || o.goalTargetDate !== undefined || o.goalMode !== undefined;
  if (shapesGoal && isCardOrLoan(current)) {
    throw new YnabCliError(
      'Goal frequency, date and mode cannot be set on credit card payment, loan or internal categories through the API. ' +
        'Change them in the YNAB app; --goal-target and --clear-goal still work.',
      400
    );
  }

  if (o.goalFrequency && isMultiPeriod(current) && !o.replaceGoal) {
    throw new YnabCliError(
      `This category's goal repeats every ${current.goal_cadence_frequency ?? ''} periods (cadence ${current.goal_cadence}), ` +
        'which the API cannot recreate. --goal-frequency would replace it with a plain ' +
        `${o.goalFrequency} goal. Add --replace-goal to do that anyway.`,
      409
    );
  }

  // goal_frequency requires goal_target in the same request; reuse the current amount
  let target = o.goalTarget !== undefined ? amountToMilliunits(o.goalTarget) : undefined;
  if (o.goalFrequency && target === undefined) {
    if (!hasGoal || !current.goal_target) {
      throw new YnabCliError(`--goal-frequency needs a target amount; this category has no goal. Example:\n  ${EXAMPLE}`, 400);
    }
    target = current.goal_target;
  }

  const frequency = o.goalFrequency;
  const willBeWeekly = frequency ? frequency === 'weekly' : current.goal_cadence === 2;
  const willBeYearly = frequency ? frequency === 'yearly' : current.goal_cadence === 13;

  let date: string | null | undefined;
  if (o.goalTargetDate !== undefined) {
    if (o.goalTargetDate.trim() === '') {
      if (willBeYearly) {
        throw new YnabCliError('A yearly goal needs a target date, so it cannot be removed', 400);
      }
      date = null;
    } else {
      date = parseDate(o.goalTargetDate);
    }
    if (date && willBeWeekly) {
      throw new YnabCliError(
        'Weekly goals cannot take a target date (the API has no way to set the weekday). Set the weekday in the YNAB app.',
        400
      );
    }
    if (!hasGoal && target === undefined) {
      throw new YnabCliError(`--goal-target-date needs a goal. Add --goal-target to create one. Example:\n  ${EXAMPLE}`, 400);
    }
  }

  if (frequency === 'yearly' && !date) {
    throw new YnabCliError(
      '--goal-frequency yearly needs --goal-target-date (the next due date). Example:\n' +
        '  ynab categories update <id> --goal-frequency yearly --goal-target-date 2027-03-01',
      400
    );
  }

  if (o.goalMode) {
    const willBeNeed = frequency !== undefined || (!hasGoal && target !== undefined) || current.goal_type === 'NEED';
    if (!willBeNeed) {
      throw new YnabCliError(
        `--goal-mode only applies to "Needed for Spending" (NEED) goals; this goal is ${current.goal_type ?? 'missing'}`,
        400
      );
    }
    patch.goal_needs_whole_amount = o.goalMode === 'set-aside';
  }

  if (target !== undefined) patch.goal_target = target;
  if (frequency) patch.goal_frequency = frequency;
  if (date !== undefined) patch.goal_target_date = date;
  return patch;
}

/**
 * Compare what YNAB returned with what was sent. YNAB answers 200 even when it ignores
 * a field, so a mismatch here is the only signal that a goal change did not apply.
 */
export function verifyGoalApplied(sent: GoalPatch, result: CurrentCategory): string[] {
  const problems: string[] = [];
  const check = (field: string, want: unknown, got: unknown) => {
    if (want !== got) problems.push(`${field}: sent ${JSON.stringify(want)}, got ${JSON.stringify(got ?? null)}`);
  };

  if ('goal_target' in sent) {
    if (sent.goal_target === null) {
      check('goal_type', null, result.goal_type ?? null);
    } else {
      check('goal_target', sent.goal_target, result.goal_target);
      if (result.goal_type == null) problems.push('goal_type: expected a goal, got none');
    }
  }
  if (sent.goal_frequency) {
    check('goal_type', 'NEED', result.goal_type);
    check('goal_cadence', CADENCE[sent.goal_frequency], result.goal_cadence);
    check('goal_cadence_frequency', 1, result.goal_cadence_frequency);
  }
  if ('goal_target_date' in sent) {
    const want = sent.goal_target_date ?? null;
    const got = result.goal_target_date ?? null;
    // A monthly target may report its due date as goal_day instead of a full date
    const dayMatches = want !== null && result.goal_cadence === 1 && result.goal_day === Number(want.slice(8, 10));
    if (want !== got && !dayMatches) check('goal_target_date', want, got);
  }
  if ('goal_needs_whole_amount' in sent) {
    check('goal_needs_whole_amount', sent.goal_needs_whole_amount, result.goal_needs_whole_amount);
  }
  return problems;
}

/**
 * Update a category, validating goal changes before writing and verifying them after.
 * Shared by `ynab categories update` and the MCP `update_category` tool.
 */
export async function updateCategory(id: string, o: CategoryUpdateOptions, budgetId?: string) {
  if (o.name !== undefined && o.name.trim() === '') {
    throw new YnabCliError('Category name cannot be empty or whitespace', 400);
  }

  const fields: GoalPatch = {};
  if (o.name !== undefined) fields.name = o.name.trim();
  if (o.note !== undefined) fields.note = o.note.trim() || null;
  if (o.categoryGroupId !== undefined) fields.category_group_id = o.categoryGroupId;

  const goalFlags = hasGoalOptions(o);
  if (Object.keys(fields).length === 0 && !goalFlags) {
    throw new YnabCliError(
      'Nothing to update. Pass --name, --note, --category-group-id, or a goal flag (--goal-target, ' +
        '--goal-frequency, --goal-target-date, --goal-mode, --clear-goal). Example:\n  ' +
        EXAMPLE,
      400
    );
  }

  const current = goalFlags ? await client.getCategory(id, budgetId) : undefined;
  const goal = current ? buildGoalPatch(current, o) : {};
  const body: GoalPatch = { ...fields, ...goal };

  if (o.dryRun) {
    const plan = await client.getBudgetId(budgetId);
    return {
      dry_run: true,
      method: 'PATCH',
      path: `/plans/${plan}/categories/${id}`,
      body: { category: body },
      ...(current ? { current_goal: describeGoal(current) } : {}),
    };
  }

  if (Object.keys(body).length === 0) {
    // --clear-goal on a category without a goal: nothing to do, safe to retry
    return { ...current, changed: false };
  }

  const result = await client.updateCategory(id, { category: body }, budgetId);
  const problems = verifyGoalApplied(goal, result);
  if (problems.length > 0) {
    throw new YnabCliError(
      `YNAB returned 200 but did not apply the goal change (${problems.join('; ')}). Check the category in the YNAB app.`,
      502
    );
  }
  return result;
}
