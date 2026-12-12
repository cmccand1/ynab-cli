import { describe, expect, it } from 'vitest';
import { ExistingCategoryToJSON } from 'ynab';
import { buildGoalPatch, checkGoalInput, describeGoal, hasGoalOptions, verifyGoalApplied } from './category-goals.js';

const none = { goal_type: null, internal: false };
const monthly = {
  goal_type: 'NEED' as const, goal_cadence: 1, goal_cadence_frequency: 1, goal_target: 21480,
  goal_target_date: '2026-12-04', goal_day: 4, goal_needs_whole_amount: true, internal: false,
};
const yearly = { ...monthly, goal_cadence: 13, goal_target: 327290, goal_target_date: '2027-02-27' };
const weekly = { ...monthly, goal_cadence: 2, goal_target_date: null };
const everySixMonths = { ...monthly, goal_cadence: 1, goal_cadence_frequency: 6 };

const code = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return (e as { statusCode?: number }).statusCode;
  }
  return 'no error';
};

const failure = (fn: () => unknown) => {
  try {
    fn();
  } catch (e) {
    return e as { message: string; statusCode: number; hint?: string };
  }
  throw new Error('expected an error');
};

describe('checkGoalInput', () => {
  it('accepts every valid combination without knowing the category', () => {
    expect(() => checkGoalInput({})).not.toThrow();
    expect(() => checkGoalInput({ clearGoal: true })).not.toThrow();
    expect(() => checkGoalInput({ goalTarget: 15.99, goalFrequency: 'monthly', goalTargetDate: '2026-12-13' })).not.toThrow();
    expect(() => checkGoalInput({ goalFrequency: 'weekly', goalMode: 'refill', replaceGoal: true })).not.toThrow();
    expect(() => checkGoalInput({ goalTargetDate: '' })).not.toThrow();
  });

  it('refuses clearing together with any other goal input', () => {
    expect(code(() => checkGoalInput({ clearGoal: true, goalTarget: 5 }))).toBe(400);
    expect(code(() => checkGoalInput({ clearGoal: true, goalFrequency: 'monthly' }))).toBe(400);
    expect(code(() => checkGoalInput({ clearGoal: true, goalTargetDate: '' }))).toBe(400);
    expect(code(() => checkGoalInput({ clearGoal: true, goalMode: 'refill' }))).toBe(400);
    expect(code(() => checkGoalInput({ clearGoal: true, replaceGoal: true }))).toBe(400);
    expect(code(() => checkGoalInput({ clearGoal: true, replaceGoal: false }))).toBe('no error');
  });

  it('refuses values that are wrong on their own', () => {
    expect(code(() => checkGoalInput({ goalTarget: -1 }))).toBe(400);
    expect(code(() => checkGoalInput({ goalTarget: Number.NaN }))).toBe(400);
    expect(code(() => checkGoalInput({ goalTarget: 1.23456 }))).toBe(400);
    expect(code(() => checkGoalInput({ goalTarget: '5' as unknown as number }))).toBe(400);
    expect(code(() => checkGoalInput({ goalTargetDate: '2026-02-30' }))).toBe(400);
    expect(code(() => checkGoalInput({ goalFrequency: 'daily' as 'monthly' }))).toBe(400);
    expect(code(() => checkGoalInput({ goalMode: 'both' as 'refill' }))).toBe(400);
  });

  it('refuses yearly without a date and weekly with one', () => {
    expect(code(() => checkGoalInput({ goalFrequency: 'yearly' }))).toBe(400);
    expect(code(() => checkGoalInput({ goalFrequency: 'yearly', goalTargetDate: '' }))).toBe(400);
    expect(code(() => checkGoalInput({ goalFrequency: 'weekly', goalTargetDate: '2026-12-20' }))).toBe(400);
  });

  it('words its errors for the CLI and MCP alike, with the command to run as the hint', () => {
    const error = failure(() => checkGoalInput({ goalTarget: -5 }));
    expect(error.message).toBe('Goal target must be a number greater than 0 (got -5).');
    expect(error.hint).toContain('ynab categories update <category> --clear-goal');
  });
});

describe('hasGoalOptions', () => {
  it('is true for any goal change, and false for --replace-goal alone', () => {
    expect(hasGoalOptions({})).toBe(false);
    expect(hasGoalOptions({ replaceGoal: true })).toBe(false);
    expect(hasGoalOptions({ clearGoal: false })).toBe(false);
    expect(hasGoalOptions({ clearGoal: true })).toBe(true);
    expect(hasGoalOptions({ goalTargetDate: '' })).toBe(true);
    expect(hasGoalOptions({ goalMode: 'refill' })).toBe(true);
  });
});

describe('buildGoalPatch', () => {
  it('creates a goal on a category that has none', () => {
    expect(buildGoalPatch(none, { goalTarget: 15.99, goalFrequency: 'monthly', goalTargetDate: '2026-12-13' })).toEqual({
      goal_target: 15990, goal_frequency: 'monthly', goal_target_date: '2026-12-13',
    });
  });

  it('reuses the current target when only the frequency changes', () => {
    expect(buildGoalPatch(monthly, { goalFrequency: 'yearly', goalTargetDate: '2027-12-04' })).toEqual({
      goal_target: 21480, goal_frequency: 'yearly', goal_target_date: '2027-12-04',
    });
  });

  it('refuses a frequency on a category with no goal and no target', () => {
    expect(code(() => buildGoalPatch(none, { goalFrequency: 'monthly' }))).toBe(400);
  });

  it('refuses yearly without a date, and weekly with one', () => {
    expect(code(() => buildGoalPatch(monthly, { goalFrequency: 'yearly' }))).toBe(400);
    expect(code(() => buildGoalPatch(monthly, { goalFrequency: 'weekly', goalTargetDate: '2026-12-20' }))).toBe(400);
    expect(code(() => buildGoalPatch(weekly, { goalTargetDate: '2026-12-20' }))).toBe(400);
  });

  it('clears a date with "", but not on a yearly goal', () => {
    expect(buildGoalPatch(monthly, { goalTargetDate: '' })).toEqual({ goal_target_date: null });
    expect(code(() => buildGoalPatch(yearly, { goalTargetDate: '' }))).toBe(400);
  });

  it('refuses zero and negative targets, pointing at --clear-goal', () => {
    expect(code(() => buildGoalPatch(monthly, { goalTarget: 0 }))).toBe(400);
    expect(code(() => buildGoalPatch(monthly, { goalTarget: -5 }))).toBe(400);
  });

  it('clears with null, and sends nothing when there is no goal', () => {
    expect(buildGoalPatch(monthly, { clearGoal: true })).toEqual({ goal_target: null });
    expect(buildGoalPatch(none, { clearGoal: true })).toEqual({});
    expect(code(() => buildGoalPatch(monthly, { clearGoal: true, goalTarget: 5 }))).toBe(400);
  });

  it('refuses what the API does not take for card, loan and internal categories', () => {
    const card = { goal_type: 'MF' as const, category_group_name: 'Credit Card Payments', internal: false };
    expect(code(() => buildGoalPatch(card, { goalMode: 'refill' }))).toBe(400);
    expect(code(() => buildGoalPatch(card, { goalFrequency: 'monthly', goalTarget: 50 }))).toBe(400);
    expect(failure(() => buildGoalPatch(card, { goalMode: 'refill' })).message).toBe(
      'The API cannot set the goal mode of a credit card payment category.'
    );
    expect(code(() => buildGoalPatch({ goal_type: 'DEBT', internal: false }, { goalTargetDate: '2027-01-01' }))).toBe(400);
    expect(code(() => buildGoalPatch({ goal_type: 'DEBT', internal: false }, { goalMode: 'set-aside' }))).toBe(400);
    expect(code(() => buildGoalPatch({ goal_type: null, internal: true }, { goalFrequency: 'monthly', goalTarget: 1 }))).toBe(400);
  });

  it('lets a credit card payment category take a target date and a target', () => {
    const card = { goal_type: 'MF' as const, goal_target: 100000, category_group_name: 'Credit Card Payments', internal: false };
    expect(buildGoalPatch(card, { goalTargetDate: '2027-01-01', goalTarget: 250 })).toEqual({
      goal_target: 250000,
      goal_target_date: '2027-01-01',
    });
  });

  it('takes a goal target of 0 only for a card\'s Pay Off Balance by Date target', () => {
    const payOff = { goal_type: 'TBD' as const, category_group_name: 'Credit Card Payments', internal: false };
    expect(buildGoalPatch(payOff, { goalTarget: 0 })).toEqual({ goal_target: 0 });
    expect(code(() => buildGoalPatch(monthly, { goalTarget: 0 }))).toBe(400);
    expect(code(() => buildGoalPatch({ ...payOff, goal_type: 'MF' as const }, { goalTarget: 0 }))).toBe(400);
  });

  it('refuses to flatten an every-N-months goal unless --replace-goal', () => {
    expect(code(() => buildGoalPatch(everySixMonths, { goalFrequency: 'monthly' }))).toBe(409);
    expect(buildGoalPatch(everySixMonths, { goalFrequency: 'monthly', replaceGoal: true })).toMatchObject({ goal_frequency: 'monthly' });
    expect(buildGoalPatch(everySixMonths, { goalTarget: 50 })).toEqual({ goal_target: 50000 });
  });

  it('maps --goal-mode to goal_needs_whole_amount, NEED goals only', () => {
    expect(buildGoalPatch(monthly, { goalMode: 'refill' })).toEqual({ goal_needs_whole_amount: false });
    expect(buildGoalPatch(monthly, { goalMode: 'set-aside' })).toEqual({ goal_needs_whole_amount: true });
    expect(buildGoalPatch(none, { goalTarget: 10, goalMode: 'refill' })).toEqual({
      goal_target: 10000, goal_needs_whole_amount: false,
    });
    expect(code(() => buildGoalPatch({ ...monthly, goal_type: 'TB' }, { goalMode: 'set-aside' }))).toBe(400);
    expect(code(() => buildGoalPatch(none, { goalMode: 'set-aside' }))).toBe(400);
  });

  it('refuses a date on a category with no goal unless a target comes with it', () => {
    expect(code(() => buildGoalPatch(none, { goalTargetDate: '2026-12-13' }))).toBe(400);
    expect(buildGoalPatch(none, { goalTarget: 20, goalTargetDate: '2026-12-13' })).toEqual({
      goal_target: 20000, goal_target_date: '2026-12-13',
    });
  });

  it('names the cadence it will not flatten', () => {
    const everyOtherYear = { ...monthly, goal_cadence: 14 };
    const everyThreeMonths = { ...monthly, goal_cadence: 4 };
    expect(failure(() => buildGoalPatch(everySixMonths, { goalFrequency: 'monthly' })).message).toContain('every 6 months');
    expect(failure(() => buildGoalPatch(everyOtherYear, { goalFrequency: 'yearly', goalTargetDate: '2027-01-01' })).message).toContain('every 2 years');
    expect(failure(() => buildGoalPatch(everyThreeMonths, { goalFrequency: 'monthly' })).message).toContain('every 3 months');
  });

  it('repeats the input checks, so it is safe to call on its own', () => {
    expect(code(() => buildGoalPatch(monthly, { goalTarget: 1.23456 }))).toBe(400);
    expect(code(() => buildGoalPatch(monthly, { clearGoal: true, replaceGoal: true }))).toBe(400);
  });
});

describe('describeGoal', () => {
  it('keeps the target in milliunits under goal_target, so output converts it', () => {
    expect(describeGoal(monthly)).toEqual({
      goal_type: 'NEED', goal_target: 21480, goal_target_date: '2026-12-04', goal_cadence: 1,
      goal_cadence_frequency: 1, goal_needs_whole_amount: true,
    });
    expect(describeGoal(none)).toEqual({
      goal_type: null, goal_target: null, goal_target_date: null, goal_cadence: null,
      goal_cadence_frequency: null, goal_needs_whole_amount: null,
    });
  });
});

describe('verifyGoalApplied', () => {
  it('passes when YNAB applied everything', () => {
    expect(verifyGoalApplied({ goal_target: 21480, goal_frequency: 'monthly' }, monthly)).toEqual([]);
  });

  it('reports a target YNAB ignored on a category without a goal', () => {
    expect(verifyGoalApplied({ goal_target: 10000 }, none)).not.toEqual([]);
  });

  it('reports amounts in currency units, not milliunits', () => {
    expect(verifyGoalApplied({ goal_target: 25000 }, monthly)).toEqual(['goal_target: sent 25, got 21.48']);
    expect(verifyGoalApplied({ goal_target: 10000 }, none)).toEqual([
      'goal_target: sent 10, got null',
      'goal_type: expected a goal, got none',
    ]);
  });

  it('reports a cadence that did not change', () => {
    expect(verifyGoalApplied({ goal_target: 21480, goal_frequency: 'yearly', goal_target_date: '2027-12-04' }, monthly)).not.toEqual([]);
  });

  it('accepts a monthly due date reported as goal_day', () => {
    expect(verifyGoalApplied({ goal_target_date: '2026-12-04' }, { ...monthly, goal_target_date: null })).toEqual([]);
  });

  it('expects no goal after a clear', () => {
    expect(verifyGoalApplied({ goal_target: null }, none)).toEqual([]);
    expect(verifyGoalApplied({ goal_target: null }, monthly)).not.toEqual([]);
  });
});

describe('ynab SDK serialization', () => {
  it('keeps goal_frequency and goal_target: null in the request body', () => {
    // SDK 4 silently dropped goal_frequency; this fails if a downgrade brings that back
    expect(ExistingCategoryToJSON({ goal_frequency: 'yearly', goal_target: null })).toMatchObject({
      goal_frequency: 'yearly', goal_target: null,
    });
  });
});
