import type { CommanderError } from 'commander';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api-client.js', () => ({
  client: {
    getBudgetId: vi.fn(),
    getBudgetMonths: vi.fn(),
    getBudgetMonth: vi.fn(),
    getTransactionsByMonth: vi.fn(),
    getTransactionsByCategory: vi.fn(),
    getCategories: vi.fn(),
    getMoneyMovements: vi.fn(),
    getMoneyMovementGroups: vi.fn(),
  },
}));

vi.mock('../lib/output.js', () => ({
  outputJson: vi.fn(),
  outputError: vi.fn(),
  toOutput: (data: unknown) => data,
}));

import { client } from '../lib/api-client.js';
import { outputError, outputJson } from '../lib/output.js';
import { monthTools } from '../mcp/tools/months.js';
import { BUDGET, CATEGORY, TRANSACTION } from '../test-support/ids.js';
import { createMoneyMovementsCommand } from './money-movements.js';
import { createMonthsCommand } from './months.js';

const mock = client as unknown as Record<string, ReturnType<typeof vi.fn>>;
const out = outputJson as ReturnType<typeof vi.fn>;
const err = outputError as ReturnType<typeof vi.fn>;

const months = (...args: string[]) => createMonthsCommand().parseAsync(['node', 'months', ...args]);
const movements = (...args: string[]) =>
  createMoneyMovementsCommand().parseAsync(['node', 'money-movements', ...args]);
const tool = (name: string) => monthTools.find((t) => t.name === name)!;

async function expectCliError(runIt: () => Promise<unknown>, statusCode: number) {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  await expect(runIt()).rejects.toThrow('process.exit');
  expect(err).toHaveBeenCalledWith(expect.objectContaining({ statusCode }));
  exit.mockRestore();
}

const monthRows = [
  { month: '2026-03-01', income: 500000, budgeted: 400000, activity: -350000, to_be_budgeted: 0, deleted: false },
  { month: '2026-02-01', income: 0, budgeted: 0, activity: 0, to_be_budgeted: 0, deleted: true },
];

beforeEach(() => {
  vi.clearAllMocks();
  mock.getBudgetId.mockResolvedValue(BUDGET);
  mock.getBudgetMonths.mockResolvedValue({ months: monthRows, server_knowledge: 4 });
  mock.getBudgetMonth.mockResolvedValue({ ...monthRows[0], categories: [] });
  mock.getTransactionsByMonth.mockResolvedValue({ transactions: [{ id: TRANSACTION }], server_knowledge: 5 });
  mock.getTransactionsByCategory.mockResolvedValue({ transactions: [], server_knowledge: 5 });
  mock.getMoneyMovements.mockResolvedValue({
    money_movements: [{ id: 'm1', amount: 25000, from_category_id: null, to_category_id: CATEGORY }],
    server_knowledge: 6,
  });
  mock.getMoneyMovementGroups.mockResolvedValue({
    money_movement_groups: [{ id: 'g1', month: '2026-03-01', group_created_at: '2026-03-02T10:00:00Z' }],
    server_knowledge: 6,
  });
});

describe('ynab months', () => {
  it('list prints a bare array; --active drops deleted months; --fields narrows', async () => {
    await months('list');
    expect(out).toHaveBeenLastCalledWith(monthRows);
    await months('list', '--active', '--fields', 'month,income');
    expect(out).toHaveBeenLastCalledWith([{ month: '2026-03-01', income: 500000 }]);
  });

  it('list with --last-knowledge wraps the rows', async () => {
    await months('list', '--last-knowledge', '2');
    expect(mock.getBudgetMonths).toHaveBeenCalledWith(undefined, 2);
    expect(out).toHaveBeenLastCalledWith({ months: monthRows, server_knowledge: 4 });
  });

  it('view takes YYYY-MM, a date or current', async () => {
    await months('view', '2026-03');
    expect(mock.getBudgetMonth).toHaveBeenLastCalledWith('2026-03-01', undefined);
    await months('view', '2026-03-17');
    expect(mock.getBudgetMonth).toHaveBeenLastCalledWith('2026-03-01', undefined);
    await months('view', 'current');
    expect(mock.getBudgetMonth).toHaveBeenLastCalledWith('current', undefined);
  });

  it('view refuses a bad month before any request', async () => {
    await expectCliError(() => months('view', 'March'), 400);
    expect(mock.getBudgetMonth).not.toHaveBeenCalled();
  });

  it('transactions lists the month, narrowed by the other filters', async () => {
    await months('transactions', '2026-03');
    expect(mock.getTransactionsByMonth).toHaveBeenCalledWith('2026-03-01', expect.anything());
    expect(out).toHaveBeenLastCalledWith([{ id: TRANSACTION }]);

    await months('transactions', '2026-03', '--category', CATEGORY);
    expect(mock.getTransactionsByCategory).toHaveBeenCalledWith(
      CATEGORY,
      expect.objectContaining({ sinceDate: '2026-03-01' })
    );
  });

  it('transactions has no --month of its own', async () => {
    const command = createMonthsCommand();
    const sub = command.commands.find((c) => c.name() === 'transactions')!;
    sub.exitOverride().configureOutput({ writeErr: () => {}, outputError: () => {} });
    const code = await command.parseAsync(['node', 'months', 'transactions', '2026-03', '--month', '2026-04']).then(
      () => 'no error',
      (error: CommanderError) => error.code
    );
    expect(code).toBe('commander.unknownOption');
  });

  it('the MCP tools run the same operations', async () => {
    await tool('get_budget_month').run({ month: 'current', fields: 'month' });
    expect(mock.getBudgetMonth).toHaveBeenLastCalledWith('current', undefined);
    expect(await tool('list_budget_months').run({ active: true })).toEqual([monthRows[0]]);
  });
});

describe('ynab money-movements', () => {
  it('list covers every month by default, or the month given', async () => {
    await movements('list');
    expect(mock.getMoneyMovements).toHaveBeenLastCalledWith(undefined, undefined);
    expect(out).toHaveBeenLastCalledWith([{ id: 'm1', amount: 25000, from_category_id: null, to_category_id: CATEGORY }]);

    await movements('list', '--month', '2026-03', '--fields', 'id,amount');
    expect(mock.getMoneyMovements).toHaveBeenLastCalledWith('2026-03-01', undefined);
    expect(out).toHaveBeenLastCalledWith([{ id: 'm1', amount: 25000 }]);
  });

  it('groups', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-03-31T23:30:00Z') });
    await movements('groups', '--month', 'current', '--limit', '1');
    vi.useRealTimers();
    // "current" is sent as the calendar month in UTC
    expect(mock.getMoneyMovementGroups).toHaveBeenLastCalledWith('2026-03-01', undefined);
    expect(out).toHaveBeenLastCalledWith([{ id: 'g1', month: '2026-03-01', group_created_at: '2026-03-02T10:00:00Z' }]);
  });

  it('refuses a bad month before any request', async () => {
    await expectCliError(() => movements('list', '--month', '03/2026'), 400);
    expect(mock.getMoneyMovements).not.toHaveBeenCalled();
  });

  it('the MCP tool runs the same operation', async () => {
    await tool('list_money_movements').run({ month: '2026-03' });
    expect(mock.getMoneyMovements).toHaveBeenLastCalledWith('2026-03-01', undefined);
  });
});
