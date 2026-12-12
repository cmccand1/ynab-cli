import { describe, expect, it } from 'vitest';
import { plannedWrites, withFakeApi, type RecordedRequest } from '../../test-support/fake-api.js';
import { BUDGET, CATEGORY, CATEGORY_2, GROUP, GROUP_2 } from '../../test-support/ids.js';
import {
  budgetCategory,
  createCategory,
  createCategoryGroup,
  updateCategory,
  updateCategoryGroup,
} from './categories.js';

// The real client and SDK against a stand-in API: a dry run must list exactly the writes
// the real run sends.
const monthlyGoal = {
  id: CATEGORY,
  category_group_id: GROUP,
  name: 'Groceries',
  hidden: false,
  internal: false,
  deleted: false,
  budgeted: 0,
  activity: 0,
  balance: 0,
  goal_type: 'NEED',
  goal_cadence: 1,
  goal_cadence_frequency: 1,
  goal_target: 21480,
  goal_target_date: null,
  goal_day: 4,
  goal_needs_whole_amount: true,
};
const noGoal = { ...monthlyGoal, id: CATEGORY_2, name: 'Fun', goal_type: null, goal_cadence: null, goal_target: null };

const category_groups = [
  { id: GROUP, name: 'Everyday', hidden: false, internal: false, deleted: false, categories: [monthlyGoal, noGoal] },
  { id: GROUP_2, name: 'Subscriptions', hidden: false, internal: false, deleted: false, categories: [] },
];

type Patch = { category: Record<string, unknown> };

/** A category PATCH answered the way YNAB answers one it applied in full. */
function applied(request: RecordedRequest) {
  const sent = (request.body as Patch).category;
  const result: Record<string, unknown> = { ...monthlyGoal, ...sent };
  if (sent.goal_target === null) Object.assign(result, { goal_type: null, goal_cadence: null });
  if (sent.goal_frequency) {
    const cadence = { monthly: 1, weekly: 2, yearly: 13 }[sent.goal_frequency as 'monthly' | 'weekly' | 'yearly'];
    Object.assign(result, { goal_type: 'NEED', goal_cadence: cadence, goal_cadence_frequency: 1 });
  }
  delete result.goal_frequency;
  return { category: result, server_knowledge: 1 };
}

const routes = {
  [`GET /plans/${BUDGET}/categories`]: { category_groups, server_knowledge: 1 },
  [`GET /plans/${BUDGET}/categories/${CATEGORY_2}`]: { category: noGoal },
  [`GET /plans/${BUDGET}/categories/*`]: { category: monthlyGoal },
  [`POST /plans/${BUDGET}/categories`]: { category: { ...noGoal, name: 'Streaming' }, server_knowledge: 1 },
  [`POST /plans/${BUDGET}/category_groups`]: { category_group: category_groups[1], server_knowledge: 1 },
  [`PATCH /plans/${BUDGET}/category_groups/*`]: { category_group: category_groups[0], server_knowledge: 1 },
  [`PATCH /plans/${BUDGET}/categories/*`]: applied,
  [`PATCH /plans/${BUDGET}/months/*`]: { category: monthlyGoal, server_knowledge: 1 },
};

async function expectDryRunMatches(op: (dryRun: boolean) => Promise<unknown>) {
  const planned = await withFakeApi(routes, () => op(true));
  expect(planned.writes).toEqual([]);
  const real = await withFakeApi(routes, () => op(false));
  expect(real.writes.length).toBeGreaterThan(0);
  expect(plannedWrites(planned.result)).toEqual(real.writes);
  return real;
}

describe('category writes: dry run matches what is sent', () => {
  it('create, with the group found by name', async () => {
    const real = await expectDryRunMatches((dryRun) =>
      createCategory({ name: ' Streaming ', group: 'Subscriptions', note: 'Shared plan', budget: BUDGET, dryRun })
    );
    expect(real.writes).toEqual([
      {
        method: 'POST',
        path: `/plans/${BUDGET}/categories`,
        body: { category: { name: 'Streaming', category_group_id: GROUP_2, note: 'Shared plan' } },
      },
    ]);
    // The group lookup and the duplicate check share one list request
    expect(real.requests.filter((r) => r.method === 'GET')).toHaveLength(1);
  });

  it('create-group', () =>
    expectDryRunMatches((dryRun) => createCategoryGroup({ name: 'Pets', budget: BUDGET, dryRun })));

  it('update-group', async () => {
    const real = await expectDryRunMatches((dryRun) =>
      updateCategoryGroup({ group: 'Everyday', name: 'Daily', budget: BUDGET, dryRun })
    );
    expect(real.writes).toEqual([
      {
        method: 'PATCH',
        path: `/plans/${BUDGET}/category_groups/${GROUP}`,
        body: { category_group: { name: 'Daily' } },
      },
    ]);
  });

  it('update: name, cleared note and group', async () => {
    const real = await expectDryRunMatches((dryRun) =>
      updateCategory({ category: 'Groceries', name: 'Food', note: '', group: 'Subscriptions', budget: BUDGET, dryRun })
    );
    expect(real.writes[0].body).toEqual({
      category: { name: 'Food', note: null, category_group_id: GROUP_2 },
    });
  });

  it('update: a new yearly goal', async () => {
    const real = await expectDryRunMatches((dryRun) =>
      updateCategory({
        category: CATEGORY,
        goalTarget: 52.37,
        goalFrequency: 'yearly',
        goalTargetDate: '2027-01-19',
        goalMode: 'refill',
        budget: BUDGET,
        dryRun,
      })
    );
    expect(real.writes[0].body).toEqual({
      category: {
        goal_target: 52370,
        goal_frequency: 'yearly',
        goal_target_date: '2027-01-19',
        goal_needs_whole_amount: false,
      },
    });
  });

  it('update: clearing a goal sends goal_target null', async () => {
    const real = await expectDryRunMatches((dryRun) =>
      updateCategory({ category: CATEGORY, clearGoal: true, budget: BUDGET, dryRun })
    );
    expect(real.writes[0].body).toEqual({ category: { goal_target: null } });
  });

  it('update: clearing a goal that is not there plans and sends nothing', async () => {
    const op = (dryRun: boolean) => updateCategory({ category: CATEGORY_2, clearGoal: true, budget: BUDGET, dryRun });
    const planned = await withFakeApi(routes, () => op(true));
    const real = await withFakeApi(routes, () => op(false));
    expect(plannedWrites(planned.result)).toEqual([]);
    expect(real.writes).toEqual([]);
    expect(real.result).toMatchObject({ id: CATEGORY_2, goal_type: null });
    expect(real.result).not.toHaveProperty('changed');
  });

  it('budget', async () => {
    const real = await expectDryRunMatches((dryRun) =>
      budgetCategory({ category: 'Groceries', month: '2026-04', amount: 450.5, budget: BUDGET, dryRun })
    );
    expect(real.writes).toEqual([
      {
        method: 'PATCH',
        path: `/plans/${BUDGET}/months/2026-04-01/categories/${CATEGORY}`,
        body: { category: { budgeted: 450500 } },
      },
    ]);
  });

  it('budget for the current month', () =>
    expectDryRunMatches((dryRun) =>
      budgetCategory({ category: CATEGORY, month: 'current', amount: 0, budget: BUDGET, dryRun })
    ));
});
