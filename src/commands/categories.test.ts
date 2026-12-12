import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api-client.js', () => ({
  client: {
    getBudgetId: vi.fn(),
    getCategories: vi.fn(),
    getCategory: vi.fn(),
    getMonthCategory: vi.fn(),
    createCategory: vi.fn(),
    createCategoryGroup: vi.fn(),
    updateCategoryGroup: vi.fn(),
    updateCategory: vi.fn(),
    updateMonthCategory: vi.fn(),
    getTransactionsByCategory: vi.fn(),
    getAccounts: vi.fn(),
  },
}));

vi.mock('../lib/output.js', () => ({
  outputJson: vi.fn(),
  outputError: vi.fn(),
  toOutput: (data: unknown) => data,
}));

import { client } from '../lib/api-client.js';
import { outputError, outputJson } from '../lib/output.js';
import { convertMilliunitsToAmounts } from '../lib/utils.js';
import { categoryTools } from '../mcp/tools/categories.js';
import { ACCOUNT, BUDGET, CATEGORY, CATEGORY_2, GROUP, GROUP_2 } from '../test-support/ids.js';
import { createCategoriesCommand } from './categories.js';

const mock = client as unknown as Record<string, ReturnType<typeof vi.fn>>;
const out = outputJson as ReturnType<typeof vi.fn>;
const err = outputError as ReturnType<typeof vi.fn>;

const run = (...args: string[]) => createCategoriesCommand().parseAsync(['node', 'categories', ...args]);
const tool = (name: string) => categoryTools.find((t) => t.name === name)!;
const subcommand = (name: string) => createCategoriesCommand().commands.find((c) => c.name() === name)!;

/** What the command printed, as it reaches stdout: amounts converted, dry-run bodies left raw. */
const printed = () => JSON.parse(JSON.stringify(convertMilliunitsToAmounts(out.mock.calls.at(-1)![0])));

async function expectCliError(runIt: () => Promise<unknown>, statusCode: number) {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  await expect(runIt()).rejects.toThrow('process.exit');
  expect(err).toHaveBeenCalledWith(expect.objectContaining({ statusCode }));
  exit.mockRestore();
  return err.mock.calls.at(-1)![0] as { detail: string; hint?: string };
}

const HIDDEN_GROUP = '00000000-0000-4000-8000-000000009003';
const DELETED_GROUP = '00000000-0000-4000-8000-000000009004';

const groceries = {
  id: CATEGORY,
  category_group_id: GROUP,
  category_group_name: 'Everyday',
  name: 'Groceries',
  hidden: false,
  deleted: false,
  budgeted: 450000,
};
const hiddenCategory = { id: CATEGORY_2, category_group_id: GROUP, name: 'Old Gym', hidden: true, deleted: false };
const deletedCategory = { id: 'c-deleted', category_group_id: GROUP, name: 'Gone', hidden: false, deleted: true };
const tucked = { id: 'c-tucked', category_group_id: HIDDEN_GROUP, name: 'Tucked', hidden: false, deleted: false };

const everyday = {
  id: GROUP,
  name: 'Everyday',
  hidden: false,
  deleted: false,
  categories: [groceries, hiddenCategory, deletedCategory],
};
const subscriptions = { id: GROUP_2, name: 'Subscriptions', hidden: false, deleted: false, categories: [] };
const hiddenGroup = { id: HIDDEN_GROUP, name: 'Archive', hidden: true, deleted: false, categories: [tucked] };
const deletedGroup = { id: DELETED_GROUP, name: 'Retired', hidden: false, deleted: true, categories: [] };
const groups = [everyday, subscriptions, hiddenGroup, deletedGroup];

const monthlyGoal = {
  id: CATEGORY,
  name: 'Groceries',
  goal_type: 'NEED',
  goal_cadence: 1,
  goal_cadence_frequency: 1,
  goal_target: 21480,
  goal_target_date: null,
  goal_day: 4,
  goal_needs_whole_amount: true,
  internal: false,
};
const noGoal = { id: CATEGORY, name: 'Groceries', goal_type: null, internal: false };

beforeEach(() => {
  vi.clearAllMocks();
  mock.getBudgetId.mockResolvedValue(BUDGET);
  mock.getCategories.mockResolvedValue({ category_groups: groups, server_knowledge: 7 });
});

describe('ynab categories list', () => {
  it('prints the category groups as a bare array, each with its categories', async () => {
    await run('list');
    expect(out).toHaveBeenCalledWith(groups);
  });

  it('drops deleted and hidden groups and categories with --active', async () => {
    await run('list', '--active');
    expect(out).toHaveBeenCalledWith([{ ...everyday, categories: [groceries] }, subscriptions]);
  });

  it('returns one row per category with --flat, each naming its group', async () => {
    await run('list', '--flat');
    expect(out).toHaveBeenCalledWith([
      groceries,
      { ...hiddenCategory, category_group_name: 'Everyday' },
      { ...deletedCategory, category_group_name: 'Everyday' },
      { ...tucked, category_group_name: 'Archive' },
    ]);
  });

  it('applies --active, --fields and --limit to the categories with --flat', async () => {
    await run('list', '--flat', '--active', '--fields', 'id,name,category_group_name', '--limit', '1');
    expect(out).toHaveBeenCalledWith([{ id: CATEGORY, name: 'Groceries', category_group_name: 'Everyday' }]);
  });

  it('applies --fields and --limit to the groups without --flat', async () => {
    await run('list', '--fields', 'id,name', '--limit', '2');
    expect(out).toHaveBeenCalledWith([
      { id: GROUP, name: 'Everyday' },
      { id: GROUP_2, name: 'Subscriptions' },
    ]);
  });

  it('wraps the rows with server_knowledge on a delta request', async () => {
    await run('list', '--last-knowledge', '5');
    expect(mock.getCategories).toHaveBeenCalledWith(undefined, 5);
    expect(out).toHaveBeenLastCalledWith({ category_groups: groups, server_knowledge: 7 });

    await run('list', '--flat', '--active', '--last-knowledge', '5');
    expect(out).toHaveBeenLastCalledWith({ categories: [groceries], server_knowledge: 7 });
  });

  it('refuses --limit with --last-knowledge before any request', async () => {
    await expectCliError(() => run('list', '--last-knowledge', '5', '--limit', '1'), 400);
    expect(mock.getCategories).not.toHaveBeenCalled();
  });

  it('names the available fields when --fields has an unknown one', async () => {
    const error = await expectCliError(() => run('list', '--flat', '--fields', 'id,nmae'), 400);
    expect(error.detail).toContain('nmae');
    expect(error.detail).toContain('category_group_name');
  });
});

describe('ynab categories view', () => {
  beforeEach(() => {
    mock.getCategory.mockResolvedValue(groceries);
    mock.getMonthCategory.mockResolvedValue({ ...groceries, budgeted: 300000 });
  });

  it('uses an ID as given and looks a name up', async () => {
    await run('view', CATEGORY);
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(mock.getCategory).toHaveBeenCalledWith(CATEGORY, undefined);
    expect(out).toHaveBeenLastCalledWith(groceries);

    await run('view', 'groceries', '--fields', 'id,name');
    expect(mock.getCategory).toHaveBeenLastCalledWith(CATEGORY, undefined);
    expect(out).toHaveBeenLastCalledWith({ id: CATEGORY, name: 'Groceries' });
  });

  it('shows the category as budgeted in --month', async () => {
    await run('view', CATEGORY, '--month', '2026-03');
    expect(mock.getMonthCategory).toHaveBeenLastCalledWith('2026-03-01', CATEGORY, undefined);
    expect(mock.getCategory).not.toHaveBeenCalled();
    expect(out).toHaveBeenLastCalledWith({ ...groceries, budgeted: 300000 });

    await run('view', CATEGORY, '--month', 'current');
    expect(mock.getMonthCategory).toHaveBeenLastCalledWith('current', CATEGORY, undefined);
  });

  it('refuses a malformed month before any request', async () => {
    await expectCliError(() => run('view', 'Groceries', '--month', '03/2026'), 400);
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(mock.getMonthCategory).not.toHaveBeenCalled();
  });

  it('fails with not-found and a pointer to the list command for an unknown name', async () => {
    const error = await expectCliError(() => run('view', 'Nothing'), 404);
    expect(error.hint).toContain('ynab categories list');
  });

  it('refuses an empty category without a request', async () => {
    await expectCliError(() => run('view', ''), 400);
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(mock.getCategory).not.toHaveBeenCalled();
  });
});

describe('ynab categories create', () => {
  it('creates a category in a group found by name, with one lookup', async () => {
    mock.createCategory.mockResolvedValue({ id: CATEGORY_2, name: 'Streaming' });
    await run('create', '--name', ' Streaming ', '--group', 'Subscriptions', '--note', 'hi');
    expect(mock.createCategory).toHaveBeenCalledWith(
      { category: { name: 'Streaming', category_group_id: GROUP_2, note: 'hi' } },
      undefined
    );
    expect(mock.getCategories).toHaveBeenCalledTimes(1);
    expect(out).toHaveBeenCalledWith({ id: CATEGORY_2, name: 'Streaming' });
  });

  it('takes the group by ID, or by name ignoring case', async () => {
    await run('create', '--name', 'Streaming', '--group', GROUP_2);
    expect(mock.createCategory).toHaveBeenLastCalledWith(
      { category: { name: 'Streaming', category_group_id: GROUP_2 } },
      undefined
    );

    await run('create', '--name', 'Streaming', '--group', 'subscriptions');
    expect(mock.createCategory).toHaveBeenLastCalledWith(
      { category: { name: 'Streaming', category_group_id: GROUP_2 } },
      undefined
    );
  });

  it('creates a category with a goal, and checks the goal was applied', async () => {
    mock.createCategory.mockResolvedValue({
      id: CATEGORY_2,
      name: 'Car Insurance',
      goal_type: 'NEED',
      goal_target: 600000,
      goal_cadence: 13,
      goal_cadence_frequency: 1,
      goal_target_date: '2027-01-15',
    });
    await run(
      'create', '--name', 'Car Insurance', '--group', GROUP_2,
      '--goal-target', '600', '--goal-frequency', 'yearly', '--goal-target-date', '2027-01-15'
    );
    expect(mock.createCategory).toHaveBeenCalledWith(
      {
        category: {
          name: 'Car Insurance',
          category_group_id: GROUP_2,
          goal_target: 600000,
          goal_target_date: '2027-01-15',
          goal_frequency: 'yearly',
        },
      },
      undefined
    );
    expect(out).toHaveBeenCalledWith(expect.objectContaining({ id: CATEGORY_2 }));
  });

  it('fails, naming the new category, when YNAB creates it without the goal', async () => {
    mock.createCategory.mockResolvedValue({ id: CATEGORY_2, name: 'Streaming', goal_type: null, goal_target: null });
    const error = await expectCliError(
      () => run('create', '--name', 'Streaming', '--group', GROUP_2, '--goal-target', '15.99'),
      502
    );
    expect(error.detail).toContain(CATEGORY_2);
    expect(error.hint).toContain('Do not create it again');
  });

  it('refuses goal input that cannot work before any request, in words about creating', async () => {
    const create = (...goal: string[]) => () => run('create', '--name', 'X', '--group', GROUP_2, ...goal);

    const noTarget = await expectCliError(create('--goal-frequency', 'monthly'), 400);
    expect(noTarget.detail).toBe('A goal frequency needs a goal target: a new category has no goal to add it to.');
    expect(noTarget.hint).toContain('ynab categories create --name <name> --group <group> --goal-target 15.99');

    const two = await expectCliError(create('--goal-target-date', '2027-01-01', '--goal-mode', 'refill'), 400);
    expect(two.detail).toBe('A goal target date and a goal mode need a goal target: a new category has no goal to add them to.');

    const zero = await expectCliError(create('--goal-target', '0'), 400);
    expect(zero.detail).toBe('Goal target must be a number greater than 0 (got 0).');
    expect(zero.hint).toBe('Leave the goal options out to create the category without a goal.');

    const yearly = await expectCliError(create('--goal-target', '120', '--goal-frequency', 'yearly'), 400);
    expect(yearly.hint).toContain('ynab categories create');

    // None of these hints sends the caller to "categories update" for a category that does not exist
    for (const error of [noTarget, two, zero, yearly]) expect(error.hint).not.toContain('categories update');
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(mock.createCategory).not.toHaveBeenCalled();
  });

  it('reports invalid goal input rather than a duplicate name, since the input alone is wrong', async () => {
    const error = await expectCliError(
      () => run('create', '--name', 'Groceries', '--group', 'Everyday', '--goal-target', '0'),
      400
    );
    expect(error.detail).toContain('Goal target');
    expect(mock.getCategories).not.toHaveBeenCalled();
  });

  it('refuses a duplicate name in the same group', async () => {
    const error = await expectCliError(() => run('create', '--name', 'Groceries', '--group', 'Everyday'), 409);
    expect(error.detail).toContain(CATEGORY);
    expect(mock.createCategory).not.toHaveBeenCalled();
  });

  it('counts a name that differs only in case as a duplicate, because names are looked up ignoring case', async () => {
    const error = await expectCliError(() => run('create', '--name', ' groceries ', '--group', 'Everyday'), 409);
    expect(error.detail).toContain('"Groceries" already exists');
    expect(mock.createCategory).not.toHaveBeenCalled();
  });

  it('allows the name of a deleted category', async () => {
    await run('create', '--name', 'Gone', '--group', GROUP);
    expect(mock.createCategory).toHaveBeenCalled();
  });

  it('fails with not-found for an unknown, deleted or missing group', async () => {
    await expectCliError(() => run('create', '--name', 'X', '--group', 'Nope'), 404);
    await expectCliError(() => run('create', '--name', 'X', '--group', 'Retired'), 404);
    await expectCliError(() => run('create', '--name', 'X', '--group', DELETED_GROUP), 404);
    await expectCliError(() => run('create', '--name', 'X', '--group', '00000000-0000-4000-8000-00000000ffff'), 404);
    expect(mock.createCategory).not.toHaveBeenCalled();
  });

  it('refuses a blank name or group without calling the API', async () => {
    await expectCliError(() => run('create', '--name', '   ', '--group', 'Everyday'), 400);
    await expectCliError(() => run('create', '--name', 'X', '--group', ' '), 400);
    expect(mock.getCategories).not.toHaveBeenCalled();
  });

  it('marks --name and --group as required', () => {
    const required = subcommand('create')
      .options.filter((o) => o.mandatory)
      .map((o) => o.long);
    expect(required).toEqual(['--name', '--group']);
  });

  it('writes nothing on --dry-run and shows the request', async () => {
    await run('create', '--name', 'Streaming', '--group', 'Subscriptions', '--dry-run');
    expect(mock.createCategory).not.toHaveBeenCalled();
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'POST',
          path: `/plans/${BUDGET}/categories`,
          body: { category: { name: 'Streaming', category_group_id: GROUP_2 } },
        },
      ],
    });
  });
});

describe('ynab categories create-group', () => {
  it('creates a group with the trimmed name', async () => {
    mock.createCategoryGroup.mockResolvedValue({ id: GROUP_2, name: 'Streaming' });
    await run('create-group', '--name', '  Streaming ');
    expect(mock.createCategoryGroup).toHaveBeenCalledWith({ category_group: { name: 'Streaming' } }, undefined);
    expect(out).toHaveBeenCalledWith({ id: GROUP_2, name: 'Streaming' });
  });

  it('refuses a duplicate name, also one that differs only in case', async () => {
    const error = await expectCliError(() => run('create-group', '--name', 'Everyday'), 409);
    expect(error.detail).toContain(GROUP);
    const other = await expectCliError(() => run('create-group', '--name', 'EVERYDAY'), 409);
    expect(other.detail).toContain('"Everyday" already exists');
    expect(mock.createCategoryGroup).not.toHaveBeenCalled();
  });

  it('allows the name of a deleted group', async () => {
    await run('create-group', '--name', 'Retired');
    expect(mock.createCategoryGroup).toHaveBeenCalled();
  });

  it('refuses a blank name, or one over 50 characters, without calling the API', async () => {
    await expectCliError(() => run('create-group', '--name', '   '), 400);
    await expectCliError(() => run('create-group', '--name', 'x'.repeat(51)), 400);
    expect(mock.getCategories).not.toHaveBeenCalled();
  });

  it('writes nothing on --dry-run and shows the request', async () => {
    await run('create-group', '--name', 'Pets', '--dry-run');
    expect(mock.createCategoryGroup).not.toHaveBeenCalled();
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        { method: 'POST', path: `/plans/${BUDGET}/category_groups`, body: { category_group: { name: 'Pets' } } },
      ],
    });
  });
});

describe('ynab categories update-group', () => {
  it('renames a group given by ID or by name', async () => {
    mock.updateCategoryGroup.mockResolvedValue({ id: GROUP, name: 'Daily' });
    await run('update-group', GROUP, '--name', ' Daily ');
    expect(mock.updateCategoryGroup).toHaveBeenLastCalledWith(GROUP, { category_group: { name: 'Daily' } }, undefined);
    expect(out).toHaveBeenLastCalledWith({ id: GROUP, name: 'Daily' });

    await run('update-group', 'everyday', '--name', 'Daily');
    expect(mock.updateCategoryGroup).toHaveBeenLastCalledWith(GROUP, { category_group: { name: 'Daily' } }, undefined);
  });

  it('refuses the name of another group, but lets a group keep its own', async () => {
    await expectCliError(() => run('update-group', GROUP, '--name', 'Subscriptions'), 409);
    await expectCliError(() => run('update-group', GROUP, '--name', 'subscriptions'), 409);
    expect(mock.updateCategoryGroup).not.toHaveBeenCalled();

    await run('update-group', GROUP, '--name', 'Everyday');
    // Changing only the case of its own name is a rename, not a duplicate
    await run('update-group', GROUP, '--name', 'EVERYDAY');
    expect(mock.updateCategoryGroup).toHaveBeenCalledTimes(2);
  });

  it('fails with not-found for an unknown group', async () => {
    await expectCliError(() => run('update-group', 'Nope', '--name', 'X'), 404);
    await expectCliError(() => run('update-group', DELETED_GROUP, '--name', 'X'), 404);
    expect(mock.updateCategoryGroup).not.toHaveBeenCalled();
  });

  it('refuses a blank name without calling the API, and requires --name', async () => {
    await expectCliError(() => run('update-group', GROUP, '--name', ' '), 400);
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(subcommand('update-group').options.find((o) => o.long === '--name')?.mandatory).toBe(true);
  });

  it('writes nothing on --dry-run and shows the request', async () => {
    await run('update-group', 'Everyday', '--name', 'Daily', '--dry-run');
    expect(mock.updateCategoryGroup).not.toHaveBeenCalled();
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'PATCH',
          path: `/plans/${BUDGET}/category_groups/${GROUP}`,
          body: { category_group: { name: 'Daily' } },
        },
      ],
    });
  });
});

describe('ynab categories update', () => {
  const update = (...args: string[]) => run('update', CATEGORY, ...args);

  beforeEach(() => {
    mock.getCategory.mockResolvedValue(monthlyGoal);
    mock.updateCategory.mockImplementation(async () => ({ id: CATEGORY }));
  });

  it('requires something to update, before any request', async () => {
    const error = await expectCliError(() => update(), 400);
    expect(error.detail).toBe('Nothing to update.');
    expect(error.hint).toContain('ynab categories update');
    await expectCliError(() => update('--replace-goal'), 400);
    expect(mock.getCategory).not.toHaveBeenCalled();
    expect(mock.updateCategory).not.toHaveBeenCalled();
  });

  it('skips the goal lookup for plain name and note updates, and clears the note with ""', async () => {
    await update('--name', ' New ', '--note', '');
    expect(mock.getCategory).not.toHaveBeenCalled();
    expect(mock.updateCategory).toHaveBeenCalledWith(CATEGORY, { category: { name: 'New', note: null } }, undefined);
    expect(out).toHaveBeenCalledWith({ id: CATEGORY });
  });

  it('refuses a blank name', async () => {
    await expectCliError(() => update('--name', '  '), 400);
    expect(mock.updateCategory).not.toHaveBeenCalled();
  });

  it('looks the category up by name', async () => {
    await run('update', 'Groceries', '--note', 'weekly shop');
    expect(mock.updateCategory).toHaveBeenCalledWith(CATEGORY, { category: { note: 'weekly shop' } }, undefined);
  });

  it('moves the category with --group (ID or name); --category-group-id still works, hidden', async () => {
    await update('--group', 'Subscriptions');
    expect(mock.updateCategory).toHaveBeenLastCalledWith(
      CATEGORY,
      { category: { category_group_id: GROUP_2 } },
      undefined
    );

    await update('--category-group-id', GROUP_2);
    expect(mock.updateCategory).toHaveBeenLastCalledWith(
      CATEGORY,
      { category: { category_group_id: GROUP_2 } },
      undefined
    );
    expect(subcommand('update').options.find((o) => o.long === '--category-group-id')?.hidden).toBe(true);
  });

  it('refuses an empty --group before any request', async () => {
    await expectCliError(() => run('update', 'Groceries', '--group', ''), 400);
    expect(mock.getCategories).not.toHaveBeenCalled();
  });

  it('creates a yearly goal and prints the category when YNAB applied it', async () => {
    const applied = { ...monthlyGoal, goal_cadence: 13, goal_target: 52370, goal_target_date: '2027-01-19' };
    mock.updateCategory.mockResolvedValue(applied);
    await update('--goal-target', '52.37', '--goal-frequency', 'yearly', '--goal-target-date', '2027-01-19');
    expect(mock.updateCategory).toHaveBeenCalledWith(
      CATEGORY,
      { category: { goal_target: 52370, goal_frequency: 'yearly', goal_target_date: '2027-01-19' } },
      undefined
    );
    expect(out).toHaveBeenCalledWith(applied);
  });

  it('maps --goal-mode to goal_needs_whole_amount', async () => {
    mock.updateCategory.mockResolvedValue({ ...monthlyGoal, goal_needs_whole_amount: false });
    await update('--goal-mode', 'refill');
    expect(mock.updateCategory).toHaveBeenCalledWith(
      CATEGORY,
      { category: { goal_needs_whole_amount: false } },
      undefined
    );
  });

  it('removes the goal date with --goal-target-date ""', async () => {
    mock.updateCategory.mockResolvedValue({ ...monthlyGoal, goal_day: null });
    await update('--goal-target-date', '');
    expect(mock.updateCategory).toHaveBeenCalledWith(CATEGORY, { category: { goal_target_date: null } }, undefined);
  });

  it('fails loudly, in currency units, when YNAB answers 200 without applying the goal', async () => {
    mock.updateCategory.mockResolvedValue(monthlyGoal);
    const error = await expectCliError(() => update('--goal-target', '25'), 502);
    expect(error.detail).toContain('goal_target: sent 25, got 21.48');
    expect(error.detail).not.toContain('25000');

    await expectCliError(() => update('--goal-frequency', 'weekly'), 502);
  });

  it('says what else in the request went through when the goal did not', async () => {
    mock.updateCategory.mockResolvedValue({ ...monthlyGoal, name: 'Food' });
    const error = await expectCliError(() => update('--name', 'Food', '--goal-target', '25'), 502);
    expect(error.hint).toContain('name, note or group change sent with it was accepted');
    expect(error.hint).toContain(`ynab categories view ${CATEGORY}`);
  });

  it('refuses goal input that can never work before any request', async () => {
    await expectCliError(() => update('--goal-frequency', 'yearly'), 400);
    await expectCliError(() => update('--goal-frequency', 'weekly', '--goal-target-date', '2026-12-20'), 400);
    await expectCliError(() => update('--goal-target', '-5'), 400);
    await expectCliError(() => update('--goal-target', '10.12345'), 400);
    await expectCliError(() => update('--goal-target-date', '12/20/2026'), 400);
    expect(mock.getCategory).not.toHaveBeenCalled();
    expect(mock.updateCategory).not.toHaveBeenCalled();
  });

  it('refuses a goal target of 0 on a category that is not a card\'s pay-off target, without writing', async () => {
    await expectCliError(() => update('--goal-target', '0'), 400);
    expect(mock.updateCategory).not.toHaveBeenCalled();
  });

  it('refuses --clear-goal together with any other goal flag', async () => {
    for (const extra of [
      ['--goal-target', '5'],
      ['--goal-frequency', 'monthly'],
      ['--goal-target-date', '2026-12-20'],
      ['--goal-mode', 'refill'],
      ['--replace-goal'],
    ]) {
      await expectCliError(() => update('--clear-goal', ...extra), 400);
    }
    expect(mock.getCategory).not.toHaveBeenCalled();
    expect(mock.updateCategory).not.toHaveBeenCalled();
  });

  it('removes a goal with --clear-goal', async () => {
    mock.updateCategory.mockResolvedValue(noGoal);
    await update('--clear-goal');
    expect(mock.updateCategory).toHaveBeenCalledWith(CATEGORY, { category: { goal_target: null } }, undefined);
    expect(out).toHaveBeenCalledWith(noGoal);
  });

  it('returns the category as it is, writing nothing, when --clear-goal finds no goal', async () => {
    mock.getCategory.mockResolvedValue(noGoal);
    await update('--clear-goal');
    expect(mock.updateCategory).not.toHaveBeenCalled();
    expect(out).toHaveBeenLastCalledWith(noGoal);

    await update('--clear-goal', '--dry-run');
    expect(mock.updateCategory).not.toHaveBeenCalled();
    expect(printed()).toMatchObject({ dry_run: true, requests: [] });
  });

  it('will not flatten an every-N-months goal unless --replace-goal', async () => {
    const everySixMonths = { ...monthlyGoal, goal_cadence_frequency: 6 };
    mock.getCategory.mockResolvedValue(everySixMonths);
    const error = await expectCliError(() => update('--goal-frequency', 'monthly'), 409);
    expect(error.detail).toContain('every 6 months');
    expect(error.hint).toContain('--replace-goal');
    expect(mock.updateCategory).not.toHaveBeenCalled();

    mock.updateCategory.mockResolvedValue(monthlyGoal);
    await update('--goal-frequency', 'monthly', '--replace-goal');
    expect(mock.updateCategory).toHaveBeenCalledWith(
      CATEGORY,
      { category: { goal_target: 21480, goal_frequency: 'monthly' } },
      undefined
    );
  });

  it('writes nothing on --dry-run: the request stays in milliunits, the current goal is in currency units', async () => {
    await update('--goal-target', '25', '--name', 'Food', '--dry-run');
    expect(mock.updateCategory).not.toHaveBeenCalled();
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'PATCH',
          path: `/plans/${BUDGET}/categories/${CATEGORY}`,
          body: { category: { name: 'Food', goal_target: 25000 } },
        },
      ],
      current_goal: {
        goal_type: 'NEED',
        goal_target: 21.48,
        goal_target_date: null,
        goal_cadence: 1,
        goal_cadence_frequency: 1,
        goal_needs_whole_amount: true,
      },
    });
  });

  it('rejects an unknown --goal-frequency or --goal-mode through commander', async () => {
    const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
      throw new Error('process.exit');
    });
    for (const bad of [
      ['--goal-frequency', 'daily'],
      ['--goal-mode', 'both'],
    ]) {
      const cmd = createCategoriesCommand().exitOverride();
      cmd.commands.forEach((c) => c.exitOverride().configureOutput({ writeErr: () => {} }));
      await expect(cmd.parseAsync(['node', 'categories', 'update', CATEGORY, ...bad])).rejects.toThrow();
    }
    expect(mock.updateCategory).not.toHaveBeenCalled();
    exit.mockRestore();
  });
});

describe('ynab categories hide/unhide', () => {
  it.each(['hide', 'unhide'])('%s always fails without calling the API', async (verb) => {
    const error = await expectCliError(() => run(verb, 'Groceries'), 501);
    expect(error.detail).toContain(`cannot ${verb}`);
    expect(error.hint).toContain('YNAB app');
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(mock.updateCategory).not.toHaveBeenCalled();
  });
});

describe('ynab categories budget', () => {
  it('sets the total assigned for the month, in milliunits', async () => {
    mock.updateMonthCategory.mockResolvedValue({ ...groceries, budgeted: 450500 });
    await run('budget', CATEGORY, '--month', '2026-04', '--amount', '450.50');
    expect(mock.updateMonthCategory).toHaveBeenCalledWith(
      '2026-04-01',
      CATEGORY,
      { category: { budgeted: 450500 } },
      undefined
    );
    expect(out).toHaveBeenCalledWith({ ...groceries, budgeted: 450500 });
  });

  it('accepts "current" and a full date as the month, and a category name', async () => {
    await run('budget', 'Groceries', '--month', 'current', '--amount', '0');
    expect(mock.updateMonthCategory).toHaveBeenLastCalledWith('current', CATEGORY, { category: { budgeted: 0 } }, undefined);

    await run('budget', CATEGORY, '--month', '2026-04-15', '--amount', '-10');
    expect(mock.updateMonthCategory).toHaveBeenLastCalledWith(
      '2026-04-01',
      CATEGORY,
      { category: { budgeted: -10000 } },
      undefined
    );
  });

  it('refuses a malformed month or amount before any request', async () => {
    await expectCliError(() => run('budget', 'Groceries', '--month', '2026-13', '--amount', '5'), 400);
    await expectCliError(() => run('budget', 'Groceries', '--month', '2026-04', '--amount', '5.00001'), 400);
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(mock.updateMonthCategory).not.toHaveBeenCalled();
  });

  it('marks --month and --amount as required', () => {
    const required = subcommand('budget')
      .options.filter((o) => o.mandatory)
      .map((o) => o.long);
    expect(required).toEqual(['--month', '--amount']);
  });

  it('writes nothing on --dry-run and shows the request', async () => {
    await run('budget', CATEGORY, '--month', '2026-04', '--amount', '450.50', '--dry-run');
    expect(mock.updateMonthCategory).not.toHaveBeenCalled();
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'PATCH',
          path: `/plans/${BUDGET}/months/2026-04-01/categories/${CATEGORY}`,
          body: { category: { budgeted: 450500 } },
        },
      ],
    });
  });
});

describe('ynab categories transactions', () => {
  const transactions = [
    { id: 't1', date: '2026-01-05', amount: -5000, approved: true, cleared: 'cleared', account_id: ACCOUNT },
    { id: 't2', date: '2026-01-06', amount: -9000, approved: false, cleared: 'uncleared', account_id: ACCOUNT },
  ];

  beforeEach(() => {
    mock.getTransactionsByCategory.mockResolvedValue({ transactions, server_knowledge: 3 });
  });

  it('lists the category\'s transactions with the shared filters', async () => {
    await run('transactions', 'Groceries', '--since', '2026-01-01', '--approved', 'false', '--fields', 'id,amount');
    expect(mock.getTransactionsByCategory).toHaveBeenCalledWith(
      CATEGORY,
      expect.objectContaining({ sinceDate: '2026-01-01' })
    );
    expect(out).toHaveBeenCalledWith([{ id: 't2', amount: -9000 }]);
  });

  it('wraps the rows with server_knowledge on a delta request', async () => {
    await run('transactions', CATEGORY, '--last-knowledge', '2');
    expect(mock.getTransactionsByCategory).toHaveBeenCalledWith(
      CATEGORY,
      expect.objectContaining({ lastKnowledgeOfServer: 2 })
    );
    expect(out).toHaveBeenCalledWith({ transactions, server_knowledge: 3 });
  });

  it('refuses a malformed --since before any request', async () => {
    await expectCliError(() => run('transactions', 'Groceries', '--since', 'yesterday'), 400);
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(mock.getTransactionsByCategory).not.toHaveBeenCalled();
  });
});

describe('MCP category tools', () => {
  it('cover every command except hide and unhide', () => {
    expect(categoryTools.map((t) => t.cli).sort()).toEqual(
      ['budget', 'create', 'create-group', 'list', 'transactions', 'update', 'update-group', 'view']
        .map((verb) => `categories ${verb}`)
        .sort()
    );
  });

  it('share the CLI operations', async () => {
    mock.getCategory.mockResolvedValue(groceries);
    expect(await tool('get_category').run({ category: 'Groceries', fields: 'id' })).toEqual({ id: CATEGORY });

    expect(await tool('list_categories').run({ flat: true, active: true, fields: 'name' })).toEqual([
      { name: 'Groceries' },
    ]);

    mock.updateMonthCategory.mockResolvedValue(groceries);
    await tool('update_month_category').run({ category: 'Groceries', month: '2026-04', amount: 12.5 });
    expect(mock.updateMonthCategory).toHaveBeenCalledWith(
      '2026-04-01',
      CATEGORY,
      { category: { budgeted: 12500 } },
      undefined
    );

    mock.updateCategoryGroup.mockResolvedValue({ id: GROUP, name: 'Daily' });
    await tool('update_category_group').run({ group: 'Everyday', name: 'Daily' });
    expect(mock.updateCategoryGroup).toHaveBeenCalledWith(GROUP, { category_group: { name: 'Daily' } }, undefined);
  });

  it('update_category validates like the command, with wording that fits both', async () => {
    mock.getCategory.mockResolvedValue(monthlyGoal);
    await expect(tool('update_category').run({ category: CATEGORY })).rejects.toMatchObject({
      message: 'Nothing to update.',
      statusCode: 400,
    });
    await expect(tool('update_category').run({ category: CATEGORY, goalFrequency: 'daily' })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(tool('update_category').run({ category: CATEGORY, goalMode: 'both' })).rejects.toMatchObject({
      statusCode: 400,
    });
    const refused = await tool('update_category')
      .run({ category: CATEGORY, goalTarget: 0 })
      .catch((error: Error) => error);
    expect((refused as Error).message).toContain('Goal target');
    expect((refused as Error).message).not.toContain('--');
    expect(mock.updateCategory).not.toHaveBeenCalled();

    const planned = await tool('update_category').run({ category: CATEGORY, goalMode: 'refill', dryRun: true });
    expect(JSON.parse(JSON.stringify(planned)).requests[0].body).toEqual({
      category: { goal_needs_whole_amount: false },
    });
  });

  it('refuse a missing month or a non-numeric amount when called without the schema', async () => {
    await expect(tool('update_month_category').run({ category: CATEGORY, amount: 5 })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      tool('update_month_category').run({ category: CATEGORY, month: 'current', amount: '5' })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mock.updateMonthCategory).not.toHaveBeenCalled();
  });
});
