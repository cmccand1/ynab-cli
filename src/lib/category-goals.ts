import type * as ynab from 'ynab';
import { parseDate } from './dates.js';
import { YnabCliError } from './errors.js';
import { toMilliunits } from './operations/write-fields.js';
import { milliunitsToAmount } from './utils.js';

// What YNAB's category PATCH can do with goals: create or replace a "Needed for Spending"
// (NEED) target that repeats monthly, weekly or yearly, set its amount, next due date and
// set-aside/refill mode, or remove it. It cannot set other goal types, "every N months"
// cadences, a weekly due weekday, or hide a category.

export const GOAL_FREQUENCIES = ['monthly', 'weekly', 'yearly'] as const;
export type GoalFrequency = (typeof GOAL_FREQUENCIES)[number];

/** set-aside is goal_needs_whole_amount true ("Set aside another"); refill is false ("Refill up to"). */
export const GOAL_MODES = ['set-aside', 'refill'] as const;
export type GoalMode = (typeof GOAL_MODES)[number];

// goal_cadence values YNAB returns for each goal_frequency it accepts
const CADENCE: Record<GoalFrequency, number> = { monthly: 1, weekly: 2, yearly: 13 };

/** The goal inputs of a category update, named as the CLI flags. */
export interface GoalOptions {
  /** Currency units, greater than 0 */
  goalTarget?: number;
  goalFrequency?: GoalFrequency;
  /** YYYY-MM-DD, or '' to remove the date */
  goalTargetDate?: string;
  /** NEED goals: set-aside asks for the full target every period, refill tops the balance up to it */
  goalMode?: GoalMode;
  clearGoal?: boolean;
  replaceGoal?: boolean;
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

export type CategoryPatch = NonNullable<ynab.PatchCategoryWrapper['category']>;

const EXAMPLE =
  'ynab categories update <category> --goal-target 15.99 --goal-frequency monthly --goal-target-date 2026-12-13';
const CLEAR_EXAMPLE = 'ynab categories update <category> --clear-goal';
const CREATE_EXAMPLE =
  'ynab categories create --name <name> --group <group> --goal-target 15.99 --goal-frequency monthly';

/** True when the update asks for a goal change (so the current goal has to be read first). */
export function hasGoalOptions(o: GoalOptions): boolean {
  return (
    o.goalTarget !== undefined ||
    o.goalFrequency !== undefined ||
    o.goalTargetDate !== undefined ||
    o.goalMode !== undefined ||
    o.clearGoal === true
  );
}

/** The date to send: undefined when not passed, null for "" (remove it), else YYYY-MM-DD. */
function parseGoalDate(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined;
  return value.trim() === '' ? null : parseDate(value);
}

const weeklyDateError = () =>
  new YnabCliError('A weekly goal cannot take a goal target date: the API has no way to set the weekday.', 400, {
    hint: 'Leave the date out, then set the weekday in the YNAB app.',
  });

/**
 * Check the goal inputs that can be judged without knowing the category. Call this before
 * the first request; buildGoalPatch repeats it and adds the checks against the current goal.
 *
 * `forCreate`: the category does not exist yet. It has no goal, so everything about a goal
 * is known from the input alone: any goal input needs a goal target, and the target is
 * above 0. The hints then show "categories create" instead of "categories update".
 */
export function checkGoalInput(o: GoalOptions, forCreate = false): void {
  if (o.clearGoal) {
    const others =
      o.goalTarget !== undefined ||
      o.goalFrequency !== undefined ||
      o.goalTargetDate !== undefined ||
      o.goalMode !== undefined ||
      o.replaceGoal === true;
    if (others) {
      throw new YnabCliError('Clearing the goal cannot be combined with any other goal change.', 400, {
        hint: `To remove the goal, pass nothing else about the goal: ${CLEAR_EXAMPLE}`,
      });
    }
    return;
  }

  if (o.goalTarget !== undefined) {
    // 0 is valid only for a credit card's Pay Off Balance by Date target; buildGoalPatch checks that
    const inRange = forCreate ? o.goalTarget > 0 : o.goalTarget >= 0;
    if (!(typeof o.goalTarget === 'number' && inRange)) {
      throw new YnabCliError(`Goal target must be a number greater than 0 (got ${o.goalTarget}).`, 400, {
        hint: forCreate
          ? 'Leave the goal options out to create the category without a goal.'
          : `To remove the goal instead: ${CLEAR_EXAMPLE}`,
      });
    }
    toMilliunits(o.goalTarget, 'Goal target');
  }
  if (o.goalFrequency !== undefined && !GOAL_FREQUENCIES.includes(o.goalFrequency)) {
    throw new YnabCliError(
      `Invalid goal frequency "${o.goalFrequency}". Use one of: ${GOAL_FREQUENCIES.join(', ')}.`,
      400
    );
  }
  if (o.goalMode !== undefined && !GOAL_MODES.includes(o.goalMode)) {
    throw new YnabCliError(`Invalid goal mode "${o.goalMode}". Use one of: ${GOAL_MODES.join(', ')}.`, 400);
  }

  const date = parseGoalDate(o.goalTargetDate);
  if (forCreate && o.goalTarget === undefined) {
    const given = [
      o.goalFrequency !== undefined ? 'goal frequency' : '',
      o.goalTargetDate !== undefined ? 'goal target date' : '',
      o.goalMode !== undefined ? 'goal mode' : '',
    ].filter((name) => name !== '');
    if (given.length > 0) {
      const one = given.length === 1;
      throw new YnabCliError(
        `A ${given.join(' and a ')} ${one ? 'needs' : 'need'} a goal target: ` +
          `a new category has no goal to add ${one ? 'it' : 'them'} to.`,
        400,
        { hint: `Pass a goal target as well. Example: ${CREATE_EXAMPLE}` }
      );
    }
  }
  if (o.goalFrequency === 'yearly' && !date) {
    throw new YnabCliError('A yearly goal needs a goal target date (the date it is next due).', 400, {
      hint: forCreate
        ? 'Example: ynab categories create --name <name> --group <group> --goal-target 120 --goal-frequency yearly --goal-target-date 2027-03-01'
        : 'Example: ynab categories update <category> --goal-frequency yearly --goal-target-date 2027-03-01',
    });
  }
  if (o.goalFrequency === 'weekly' && date) throw weeklyDateError();
}

function isMultiPeriod(c: CurrentCategory): boolean {
  const cadence = c.goal_cadence ?? 0;
  const every = c.goal_cadence_frequency ?? 1;
  if (cadence >= 3 && cadence <= 12) return true; // every 2-11 months
  if (cadence === 14) return true; // every 2 years
  return (cadence === 1 || cadence === 2 || cadence === 13) && every > 1;
}

/** "every 6 months": a cadence YNAB reports but its PATCH cannot set. */
function describeCadence(c: CurrentCategory): string {
  const cadence = c.goal_cadence ?? 0;
  if (cadence >= 3 && cadence <= 12) return `every ${cadence - 1} months`;
  if (cadence === 14) return 'every 2 years';
  const unit = cadence === 2 ? 'weeks' : cadence === 13 ? 'years' : 'months';
  return `every ${c.goal_cadence_frequency ?? 1} ${unit}`;
}

const isCardPayment = (c: CurrentCategory): boolean => c.category_group_name === 'Credit Card Payments';

const SHAPING_INPUTS = {
  goalFrequency: 'goal frequency',
  goalTargetDate: 'goal target date',
  goalMode: 'goal mode',
} as const;

/**
 * The goal inputs the API does not take for this kind of category (models/ExistingCategory.d.ts):
 * no frequency or mode for credit card payment categories, and none of the three for a
 * category paired to a loan account. Internal categories are refused all three, untested.
 */
function unsupportedInputs(c: CurrentCategory): { what: string; inputs: (keyof typeof SHAPING_INPUTS)[] } | null {
  if (c.internal) return { what: 'an internal category', inputs: ['goalFrequency', 'goalTargetDate', 'goalMode'] };
  if (c.goal_type === 'DEBT') {
    return { what: 'a category paired to a loan account', inputs: ['goalFrequency', 'goalTargetDate', 'goalMode'] };
  }
  if (isCardPayment(c)) return { what: 'a credit card payment category', inputs: ['goalFrequency', 'goalMode'] };
  return null;
}

/** The goal as it stands, for the dry run. goal_target is in milliunits, like every result. */
export function describeGoal(c: CurrentCategory) {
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
 * Validate goal inputs against the category's current goal and build the PATCH fields.
 * Throws before any write when YNAB cannot do what was asked.
 */
export function buildGoalPatch(current: CurrentCategory, o: GoalOptions): CategoryPatch {
  checkGoalInput(o);
  const hasGoal = current.goal_type != null;
  const patch: CategoryPatch = {};

  if (o.clearGoal) {
    if (hasGoal) patch.goal_target = null;
    return patch;
  }

  const limits = unsupportedInputs(current);
  const refused = limits?.inputs.filter((input) => o[input] !== undefined) ?? [];
  if (limits && refused.length > 0) {
    const names = refused.map((input) => SHAPING_INPUTS[input]).join(' and ');
    throw new YnabCliError(`The API cannot set the ${names} of ${limits.what}.`, 400, {
      hint: 'Change it in the YNAB app. Setting the goal target and clearing the goal still work here.',
    });
  }
  if (o.goalTarget === 0 && !(isCardPayment(current) && current.goal_type === 'TBD')) {
    throw new YnabCliError(
      'Goal target must be a number greater than 0. Only a credit card\'s "Pay Off Balance by Date" target takes 0.',
      400,
      { hint: `To remove the goal instead: ${CLEAR_EXAMPLE}` }
    );
  }

  if (o.goalFrequency && isMultiPeriod(current) && !o.replaceGoal) {
    throw new YnabCliError(
      `This category's goal repeats ${describeCadence(current)}, which the API cannot recreate: ` +
        `setting a goal frequency would replace it with a plain ${o.goalFrequency} goal.`,
      409,
      { hint: 'Add --replace-goal to replace it anyway. Changing only the goal target keeps the cadence.' }
    );
  }

  // goal_frequency requires goal_target in the same request; reuse the current amount
  let target = o.goalTarget !== undefined ? toMilliunits(o.goalTarget, 'Goal target') : undefined;
  if (o.goalFrequency && target === undefined) {
    if (!hasGoal || !current.goal_target) {
      throw new YnabCliError(
        'A goal frequency needs a goal target, and this category has no goal to take one from.',
        400,
        { hint: `Pass a goal target as well. Example: ${EXAMPLE}` }
      );
    }
    target = current.goal_target;
  }

  const frequency = o.goalFrequency;
  const willBeWeekly = frequency ? frequency === 'weekly' : current.goal_cadence === 2;
  const willBeYearly = frequency ? frequency === 'yearly' : current.goal_cadence === 13;

  const date = parseGoalDate(o.goalTargetDate);
  if (date === null && willBeYearly) {
    throw new YnabCliError('A yearly goal needs its target date, so the date cannot be removed.', 400, {
      hint: 'Pass a new date, or change the goal frequency to monthly or weekly.',
    });
  }
  if (date && willBeWeekly) throw weeklyDateError();
  if (date !== undefined && !hasGoal && target === undefined) {
    throw new YnabCliError('A goal target date needs a goal, and this category has none.', 400, {
      hint: `Pass a goal target to create one. Example: ${EXAMPLE}`,
    });
  }

  if (o.goalMode !== undefined) {
    const willBeNeed = frequency !== undefined || (!hasGoal && target !== undefined) || current.goal_type === 'NEED';
    if (!willBeNeed) {
      throw new YnabCliError(
        'The goal mode only applies to "Needed for Spending" (NEED) goals; ' +
          (hasGoal ? `this category's goal is ${current.goal_type}.` : 'this category has no goal.'),
        400,
        { hint: `Set a goal frequency (with a goal target) to make it a NEED goal. Example: ${EXAMPLE}` }
      );
    }
  }

  if (target !== undefined) patch.goal_target = target;
  if (date !== undefined) patch.goal_target_date = date;
  if (o.goalMode !== undefined) patch.goal_needs_whole_amount = o.goalMode === 'set-aside';
  if (frequency) patch.goal_frequency = frequency;
  return patch;
}

/**
 * Compare what YNAB returned with what was sent. YNAB answers 200 even when it ignores
 * a field, so a mismatch here is the only signal that a goal change did not apply.
 * Returns one line per field that differs, amounts in currency units.
 */
export function verifyGoalApplied(sent: CategoryPatch, result: CurrentCategory): string[] {
  const problems: string[] = [];
  const show = (field: string, value: unknown) =>
    JSON.stringify(field === 'goal_target' && typeof value === 'number' ? milliunitsToAmount(value) : (value ?? null));
  const check = (field: string, want: unknown, got: unknown) => {
    if (want !== got) problems.push(`${field}: sent ${show(field, want)}, got ${show(field, got)}`);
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
