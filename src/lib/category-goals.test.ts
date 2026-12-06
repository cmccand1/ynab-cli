import { describe, expect, it } from 'vitest';
import { ExistingCategoryToJSON } from 'ynab';
import { buildGoalPatch, verifyGoalApplied } from './category-goals.js';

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

  it('refuses shaping card, loan and internal goals', () => {
    expect(code(() => buildGoalPatch({ goal_type: 'MF', category_group_name: 'Credit Card Payments', internal: false }, { goalMode: 'refill' }))).toBe(400);
    expect(code(() => buildGoalPatch({ goal_type: 'DEBT', internal: false }, { goalTargetDate: '2027-01-01' }))).toBe(400);
    expect(code(() => buildGoalPatch({ goal_type: null, internal: true }, { goalFrequency: 'monthly', goalTarget: 1 }))).toBe(400);
  });

  it('refuses to flatten an every-N-months goal unless --replace-goal', () => {
    expect(code(() => buildGoalPatch(everySixMonths, { goalFrequency: 'monthly' }))).toBe(409);
    expect(buildGoalPatch(everySixMonths, { goalFrequency: 'monthly', replaceGoal: true })).toMatchObject({ goal_frequency: 'monthly' });
    expect(buildGoalPatch(everySixMonths, { goalTarget: 50 })).toEqual({ goal_target: 50000 });
  });

  it('maps --goal-mode to goal_needs_whole_amount, NEED goals only', () => {
    expect(buildGoalPatch(monthly, { goalMode: 'refill' })).toEqual({ goal_needs_whole_amount: false });
    expect(code(() => buildGoalPatch({ ...monthly, goal_type: 'TB' }, { goalMode: 'set-aside' }))).toBe(400);
  });
});

describe('verifyGoalApplied', () => {
  it('passes when YNAB applied everything', () => {
    expect(verifyGoalApplied({ goal_target: 21480, goal_frequency: 'monthly' }, monthly)).toEqual([]);
  });

  it('reports a target YNAB ignored on a category without a goal', () => {
    expect(verifyGoalApplied({ goal_target: 10000 }, none)).not.toEqual([]);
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
