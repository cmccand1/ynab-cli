import type { CommanderError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AccountType } from 'ynab';

vi.mock('../lib/api-client.js', () => ({
  client: {
    getBudgetId: vi.fn(),
    getAccounts: vi.fn(),
    getAccount: vi.fn(),
    createAccount: vi.fn(),
    getCategories: vi.fn(),
    getPayees: vi.fn(),
    getTransactionsByAccount: vi.fn(),
    getTransactionsByCategory: vi.fn(),
    createTransaction: vi.fn(),
    updateTransactions: vi.fn(),
  },
}));

vi.mock('../lib/output.js', () => ({
  outputJson: vi.fn(),
  outputError: vi.fn(),
  toOutput: (data: unknown) => data,
}));

import { client } from '../lib/api-client.js';
import { YnabCliError } from '../lib/errors.js';
import { ACCOUNT_TYPES } from '../lib/operations/accounts.js';
import { outputError, outputJson } from '../lib/output.js';
import { convertMilliunitsToAmounts } from '../lib/utils.js';
import { accountTools } from '../mcp/tools/accounts.js';
import { ACCOUNT, ACCOUNT_2, BUDGET, CATEGORY, TRANSACTION } from '../test-support/ids.js';
import { createAccountsCommand } from './accounts.js';

const mock = client as unknown as Record<string, ReturnType<typeof vi.fn>>;
const out = outputJson as ReturnType<typeof vi.fn>;
const err = outputError as ReturnType<typeof vi.fn>;

const run = (...args: string[]) => createAccountsCommand().parseAsync(['node', 'accounts', ...args]);
const tool = (name: string) => accountTools.find((t) => t.name === name)!;

/** What a result looks like once printed: amounts converted, raw values written out. */
const asPrinted = (data: unknown) => JSON.parse(JSON.stringify(convertMilliunitsToAmounts(data)));
const printed = () => asPrinted(out.mock.lastCall![0]);

async function expectCliError(runIt: () => Promise<unknown>, statusCode: number) {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  await expect(runIt()).rejects.toThrow('process.exit');
  expect(err).toHaveBeenCalledWith(expect.objectContaining({ statusCode }));
  exit.mockRestore();
}

/** The code of the usage error Commander itself raises (a missing or invalid option). */
async function usageErrorCode(...args: string[]): Promise<string> {
  const command = createAccountsCommand();
  for (const sub of command.commands) {
    sub.exitOverride().configureOutput({ writeErr: () => {}, outputError: () => {} });
  }
  try {
    await command.parseAsync(['node', 'accounts', ...args]);
  } catch (error) {
    return (error as CommanderError).code;
  }
  return 'no error';
}

const checking = {
  id: ACCOUNT,
  name: 'Checking',
  type: 'checking',
  closed: false,
  deleted: false,
  balance: 150000,
  cleared_balance: 100000,
  uncleared_balance: 50000,
};
const accounts = [
  checking,
  { id: ACCOUNT_2, name: 'Old Card', type: 'creditCard', closed: true, deleted: false, balance: 0 },
  { id: 'gone', name: 'Gone', type: 'cash', closed: false, deleted: true, balance: 0 },
];

const readyToAssign = {
  category_groups: [
    {
      id: 'internal',
      name: 'Internal Master Category',
      categories: [{ id: CATEGORY, name: 'Inflow: Ready to Assign' }],
    },
  ],
};

beforeEach(() => {
  vi.clearAllMocks();
  mock.getBudgetId.mockResolvedValue(BUDGET);
  mock.getAccounts.mockResolvedValue({ accounts, server_knowledge: 9 });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ynab accounts list', () => {
  it('prints a bare array, and drops closed and deleted accounts with --active', async () => {
    await run('list');
    expect(mock.getAccounts).toHaveBeenCalledWith(undefined, undefined);
    expect(out).toHaveBeenLastCalledWith(accounts);

    await run('list', '--active', '--fields', 'id,name');
    expect(out).toHaveBeenLastCalledWith([{ id: ACCOUNT, name: 'Checking' }]);
  });

  it('keeps the first rows with --limit', async () => {
    await run('list', '--limit', '2', '--fields', 'name');
    expect(out).toHaveBeenLastCalledWith([{ name: 'Checking' }, { name: 'Old Card' }]);
  });

  it('wraps the rows with server_knowledge on a delta request', async () => {
    await run('list', '--last-knowledge', '5', '--budget', BUDGET);
    expect(mock.getAccounts).toHaveBeenCalledWith(BUDGET, 5);
    expect(out).toHaveBeenCalledWith({ accounts, server_knowledge: 9 });
  });

  it('refuses --limit with --last-knowledge before any request', async () => {
    await expectCliError(() => run('list', '--last-knowledge', '5', '--limit', '1'), 400);
    expect(mock.getAccounts).not.toHaveBeenCalled();
  });

  it('names the available fields when --fields has an unknown one', async () => {
    await expectCliError(() => run('list', '--fields', 'id,balanse'), 400);
    expect(err.mock.calls[0][0].detail).toContain('balanse');
    expect(err.mock.calls[0][0].detail).toContain('cleared_balance');
  });
});

describe('ynab accounts view', () => {
  it('uses an ID as given and looks a name up, ignoring case', async () => {
    mock.getAccount.mockResolvedValue(checking);
    await run('view', ACCOUNT);
    expect(mock.getAccounts).not.toHaveBeenCalled();
    expect(mock.getAccount).toHaveBeenCalledWith(ACCOUNT, undefined);
    expect(out).toHaveBeenLastCalledWith(checking);

    await run('view', 'checking', '--fields', 'id,cleared_balance');
    expect(mock.getAccount).toHaveBeenLastCalledWith(ACCOUNT, undefined);
    expect(out).toHaveBeenLastCalledWith({ id: ACCOUNT, cleared_balance: 100000 });
  });

  it('prefers the open account when a closed one has the same name', async () => {
    mock.getAccounts.mockResolvedValue({
      accounts: [
        { id: ACCOUNT_2, name: 'Visa', type: 'creditCard', closed: true, deleted: false },
        { id: ACCOUNT, name: 'Visa', type: 'creditCard', closed: false, deleted: false },
      ],
    });
    mock.getAccount.mockResolvedValue(checking);
    await run('view', 'Visa');
    expect(mock.getAccount).toHaveBeenCalledWith(ACCOUNT, undefined);
  });

  it('fails with not-found and a pointer to the list command for an unknown name', async () => {
    await expectCliError(() => run('view', 'Nowhere'), 404);
    expect(err.mock.calls[0][0].hint).toContain('ynab accounts list');
    expect(mock.getAccount).not.toHaveBeenCalled();
  });

  it('finds an account whose name YNAB stores with surrounding whitespace, under either spelling', async () => {
    mock.getAccounts.mockResolvedValue({
      accounts: [{ id: ACCOUNT, name: 'Cash ', type: 'cash', closed: false, deleted: false }],
    });
    mock.getAccount.mockResolvedValue(checking);
    for (const spelling of ['Cash', 'Cash ', ' cash']) {
      await run('view', spelling);
      expect(mock.getAccount).toHaveBeenLastCalledWith(ACCOUNT, undefined);
    }
  });

  it('refuses an empty --fields before any request, from the CLI and the MCP tool alike', async () => {
    for (const fields of ['', ',']) {
      await expectCliError(() => run('view', 'Checking', '--fields', fields), 400);
      expect(err.mock.lastCall![0].detail).toContain('--fields is empty');
    }
    await expect(tool('get_account').run({ account: 'Checking', fields: '' })).rejects.toMatchObject({ statusCode: 400 });
    expect(mock.getAccounts).not.toHaveBeenCalled();
    expect(mock.getAccount).not.toHaveBeenCalled();
  });
});

describe('ynab accounts create', () => {
  it('creates the account with a trimmed name and the balance in milliunits', async () => {
    const created = { id: ACCOUNT_2, name: 'Visa', type: 'creditCard', balance: -250500 };
    mock.createAccount.mockResolvedValue(created);
    await run('create', '--name', '  Visa ', '--type', 'creditCard', '--balance', '-250.50');
    expect(mock.createAccount).toHaveBeenCalledWith(
      { account: { name: 'Visa', type: 'creditCard', balance: -250500 } },
      undefined
    );
    expect(out).toHaveBeenCalledWith(created);
  });

  it('needs --name, --type and --balance, a known type and a plain number', async () => {
    expect(await usageErrorCode('create', '--type', 'savings', '--balance', '1')).toBe(
      'commander.missingMandatoryOptionValue'
    );
    expect(await usageErrorCode('create', '--name', 'A', '--balance', '1')).toBe(
      'commander.missingMandatoryOptionValue'
    );
    expect(await usageErrorCode('create', '--name', 'A', '--type', 'savings')).toBe(
      'commander.missingMandatoryOptionValue'
    );
    expect(await usageErrorCode('create', '--name', 'A', '--type', 'piggybank', '--balance', '1')).toBe(
      'commander.invalidArgument'
    );
    expect(await usageErrorCode('create', '--name', 'A', '--type', 'savings', '--balance', 'lots')).toBe(
      'commander.invalidArgument'
    );
    expect(mock.getAccounts).not.toHaveBeenCalled();
    expect(mock.createAccount).not.toHaveBeenCalled();
  });

  it('refuses an empty name and a balance finer than a thousandth, before any request', async () => {
    await expectCliError(() => run('create', '--name', '  ', '--type', 'savings', '--balance', '1'), 400);
    await expectCliError(() => run('create', '--name', 'A', '--type', 'savings', '--balance', '1.2345'), 400);
    expect(mock.getAccounts).not.toHaveBeenCalled();
    expect(mock.createAccount).not.toHaveBeenCalled();
  });

  it('refuses a name an open account already has, ignoring case, and names that account', async () => {
    await expectCliError(() => run('create', '--name', 'CHECKING', '--type', 'checking', '--balance', '0'), 409);
    expect(err.mock.calls[0][0].detail).toContain('"Checking"');
    expect(err.mock.calls[0][0].hint).toContain(ACCOUNT);
    expect(mock.createAccount).not.toHaveBeenCalled();
  });

  it('refuses the duplicate in a dry run too', async () => {
    await expectCliError(
      () => run('create', '--name', 'Checking', '--type', 'checking', '--balance', '0', '--dry-run'),
      409
    );
    expect(out).not.toHaveBeenCalled();
  });

  it('allows the name of a closed or deleted account', async () => {
    mock.createAccount.mockResolvedValue({ id: 'new' });
    await run('create', '--name', 'Old Card', '--type', 'creditCard', '--balance', '0');
    await run('create', '--name', 'Gone', '--type', 'cash', '--balance', '0');
    expect(mock.createAccount).toHaveBeenCalledTimes(2);
  });

  it('writes nothing on --dry-run and shows the request', async () => {
    await run('create', '--name', 'Emergency Fund', '--type', 'savings', '--balance', '2500', '--dry-run');
    expect(mock.createAccount).not.toHaveBeenCalled();
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'POST',
          path: `/plans/${BUDGET}/accounts`,
          body: { account: { name: 'Emergency Fund', type: 'savings', balance: 2500000 } },
        },
      ],
    });
  });

  it('offers every account type the SDK knows', () => {
    expect([...ACCOUNT_TYPES].sort()).toEqual(Object.values(AccountType).sort());
  });
});

describe('ynab accounts transactions', () => {
  const rows = [
    { id: 't1', date: '2026-01-05', amount: -5000, approved: true, cleared: 'cleared', account_id: ACCOUNT },
    { id: 't2', date: '2026-01-06', amount: -9000, approved: false, cleared: 'uncleared', account_id: ACCOUNT },
    { id: 't3', date: '2026-01-07', amount: 20000, approved: true, cleared: 'reconciled', account_id: ACCOUNT },
  ];

  beforeEach(() => {
    mock.getTransactionsByAccount.mockResolvedValue({ transactions: rows, server_knowledge: 3 });
  });

  it('lists the account found by name, with the shared filters', async () => {
    await run(
      'transactions', 'checking', '--since', '2026-01-01', '--until', '2026-01-31', '--type', 'unapproved',
      '--cleared', 'cleared,reconciled', '--min-amount', '0', '--fields', 'id,amount'
    );
    expect(mock.getTransactionsByAccount).toHaveBeenCalledWith(ACCOUNT, {
      budgetId: undefined,
      sinceDate: '2026-01-01',
      untilDate: '2026-01-31',
      type: 'unapproved',
      lastKnowledgeOfServer: undefined,
    });
    expect(out).toHaveBeenCalledWith([{ id: 't3', amount: 20000 }]);
  });

  it('filters by approval, keeps the first rows with --limit, and still takes --status', async () => {
    await run('transactions', ACCOUNT, '--approved', 'false', '--fields', 'id');
    expect(mock.getAccounts).not.toHaveBeenCalled();
    expect(out).toHaveBeenLastCalledWith([{ id: 't2' }]);

    await run('transactions', ACCOUNT, '--limit', '1', '--fields', 'id');
    expect(out).toHaveBeenLastCalledWith([{ id: 't1' }]);

    await run('transactions', ACCOUNT, '--status', 'uncleared', '--fields', 'id');
    expect(out).toHaveBeenLastCalledWith([{ id: 't2' }]);
  });

  it('asks for a delta with --last-knowledge and returns the new server_knowledge', async () => {
    await run('transactions', ACCOUNT, '--last-knowledge', '7');
    expect(mock.getTransactionsByAccount).toHaveBeenCalledWith(
      ACCOUNT,
      expect.objectContaining({ lastKnowledgeOfServer: 7 })
    );
    expect(out).toHaveBeenCalledWith({ transactions: rows, server_knowledge: 3 });
  });

  it('narrows a category request to the account when both are given', async () => {
    mock.getTransactionsByCategory.mockResolvedValue({
      transactions: [rows[0], { ...rows[1], id: 'other', account_id: ACCOUNT_2 }],
      server_knowledge: 4,
    });
    await run('transactions', ACCOUNT, '--category', CATEGORY, '--fields', 'id');
    expect(mock.getTransactionsByCategory).toHaveBeenCalledWith(CATEGORY, expect.anything());
    expect(mock.getTransactionsByAccount).not.toHaveBeenCalled();
    expect(out).toHaveBeenCalledWith([{ id: 't1' }]);
  });

  it('refuses a malformed date or month before any request', async () => {
    await expectCliError(() => run('transactions', 'Checking', '--since', '01/05/2026'), 400);
    await expectCliError(() => run('transactions', 'Checking', '--month', 'March'), 400);
    await expectCliError(() => run('transactions', 'Checking', '--since', '2026-02-01', '--until', '2026-01-01'), 400);
    expect(mock.getAccounts).not.toHaveBeenCalled();
    expect(mock.getTransactionsByAccount).not.toHaveBeenCalled();
  });
});

describe('ynab accounts reconcile', () => {
  const transactions = [
    { id: 'a', cleared: 'cleared', deleted: false },
    { id: 'b', cleared: 'uncleared', deleted: false },
    { id: 'c', cleared: 'reconciled', deleted: false },
    { id: 'd', cleared: 'cleared', deleted: true },
  ];
  const manyCleared = (count: number) =>
    Array.from({ length: count }, (_unused, i) => ({ id: `t${i}`, cleared: 'cleared', deleted: false }));

  const reconcile = (...args: string[]) => run('reconcile', ACCOUNT, ...args);

  beforeEach(() => {
    mock.getAccount.mockResolvedValue(checking);
    mock.getTransactionsByAccount.mockResolvedValue({ transactions, server_knowledge: 3 });
    mock.getCategories.mockResolvedValue(readyToAssign);
    mock.createTransaction.mockResolvedValue({ id: TRANSACTION });
    mock.updateTransactions.mockImplementation(async (body: { transactions: { id: string }[] }) => ({
      transaction_ids: body.transactions.map((t) => t.id),
      transactions: [],
      server_knowledge: 4,
    }));
  });

  it('marks only cleared transactions reconciled when the balance matches', async () => {
    await reconcile('--balance', '100');
    expect(mock.getTransactionsByAccount).toHaveBeenCalledWith(ACCOUNT, { budgetId: undefined });
    expect(mock.updateTransactions).toHaveBeenCalledTimes(1);
    expect(mock.updateTransactions).toHaveBeenCalledWith(
      { transactions: [{ id: 'a', cleared: 'reconciled' }] },
      undefined
    );
    expect(mock.createTransaction).not.toHaveBeenCalled();
    expect(mock.getCategories).not.toHaveBeenCalled();
  });

  it('returns the balances in milliunits, which print as currency units', async () => {
    await reconcile('--balance', '100');
    expect(out.mock.lastCall![0]).toMatchObject({ cleared_balance: 100000, difference_amount: 0 });
    expect(printed()).toEqual({
      account_id: ACCOUNT,
      account_name: 'Checking',
      statement_balance: 100,
      cleared_balance: 100,
      difference_amount: 0,
      reconciled: 1,
      transaction_ids: ['a'],
      adjustment_transaction_id: null,
    });
  });

  it('finds the account by name', async () => {
    await run('reconcile', 'checking', '--balance', '100');
    expect(mock.getAccount).toHaveBeenCalledWith(ACCOUNT, undefined);
    expect(printed().account_id).toBe(ACCOUNT);
  });

  it('refuses a mismatched balance without --adjust and writes nothing', async () => {
    await expectCliError(() => reconcile('--balance', '90'), 409);
    const error = err.mock.calls[0][0];
    expect(error.detail).toContain('is 100, not 90 (difference -10)');
    expect(error.hint).toContain('--adjust');
    expect(error.hint).toContain(`ynab accounts transactions ${ACCOUNT}`);
    expect(mock.updateTransactions).not.toHaveBeenCalled();
    expect(mock.createTransaction).not.toHaveBeenCalled();
    // The mismatch is known from the account alone: the account's history is not downloaded for it
    expect(mock.getTransactionsByAccount).not.toHaveBeenCalled();
  });

  it('writes nothing on --dry-run and shows the request', async () => {
    await reconcile('--balance', '100', '--dry-run');
    expect(mock.updateTransactions).not.toHaveBeenCalled();
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'PATCH',
          path: `/plans/${BUDGET}/transactions`,
          body: { transactions: [{ id: 'a', cleared: 'reconciled' }] },
        },
      ],
      account_id: ACCOUNT,
      account_name: 'Checking',
      statement_balance: 100,
      cleared_balance: 100,
      difference_amount: 0,
      reconciled: 1,
      transaction_ids: ['a'],
      would_fail: false,
    });
  });

  it('reports a mismatch on --dry-run instead of failing', async () => {
    await reconcile('--balance', '90', '--dry-run');
    expect(printed()).toEqual({
      dry_run: true,
      requests: [],
      account_id: ACCOUNT,
      account_name: 'Checking',
      statement_balance: 90,
      cleared_balance: 100,
      difference_amount: -10,
      reconciled: 0,
      transaction_ids: [],
      would_fail: true,
    });
    expect(mock.updateTransactions).not.toHaveBeenCalled();
    expect(mock.getTransactionsByAccount).not.toHaveBeenCalled();
  });

  it('records the difference as an adjustment with --adjust, before marking anything', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 15, 12) });
    await reconcile('--balance', '90', '--adjust');
    expect(mock.createTransaction).toHaveBeenCalledWith(
      {
        transaction: {
          account_id: ACCOUNT,
          date: '2026-03-15',
          amount: -10000,
          payee_name: 'Reconciliation Balance Adjustment',
          category_id: CATEGORY,
          memo: 'Entered by ynab accounts reconcile',
          cleared: 'reconciled',
          approved: true,
        },
      },
      undefined
    );
    expect(mock.createTransaction.mock.invocationCallOrder[0]).toBeLessThan(
      mock.updateTransactions.mock.invocationCallOrder[0]
    );
    expect(printed()).toMatchObject({
      statement_balance: 90,
      cleared_balance: 100,
      difference_amount: -10,
      reconciled: 1,
      transaction_ids: ['a'],
      adjustment_transaction_id: TRANSACTION,
    });
  });

  it('previews the adjustment and the marking with --adjust --dry-run', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 15, 12) });
    await reconcile('--balance', '112.34', '--adjust', '--dry-run');
    expect(mock.createTransaction).not.toHaveBeenCalled();
    expect(mock.updateTransactions).not.toHaveBeenCalled();
    const result = printed();
    expect(result.requests.map((r: { method: string }) => r.method)).toEqual(['POST', 'PATCH']);
    // Request bodies are shown as they are sent, in milliunits
    expect(result.requests[0].body.transaction).toMatchObject({
      amount: 12340,
      date: '2026-03-15',
      category_id: CATEGORY,
    });
    expect(result).toMatchObject({ difference_amount: 12.34, reconciled: 1, would_fail: false });
  });

  it('makes no adjustment when --adjust is passed and the balance already matches', async () => {
    await reconcile('--balance', '100', '--adjust');
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(mock.createTransaction).not.toHaveBeenCalled();
    expect(printed().adjustment_transaction_id).toBeNull();
  });

  it('stops before writing when the Ready to Assign category cannot be found', async () => {
    mock.getCategories.mockResolvedValue({ category_groups: [{ id: 'g', name: 'Bills', categories: [] }] });
    await expectCliError(() => reconcile('--balance', '90', '--adjust'), 502);
    expect(mock.createTransaction).not.toHaveBeenCalled();
    expect(mock.updateTransactions).not.toHaveBeenCalled();
  });

  it('stops when YNAB does not return the adjustment, and marks nothing', async () => {
    mock.createTransaction.mockResolvedValue(undefined);
    await expectCliError(() => reconcile('--balance', '90', '--adjust'), 502);
    expect(err.mock.calls[0][0].hint).toContain('again is safe');
    expect(mock.updateTransactions).not.toHaveBeenCalled();
  });

  it('sends the updates in chunks of 500', async () => {
    mock.getTransactionsByAccount.mockResolvedValue({ transactions: manyCleared(1001) });
    await reconcile('--balance', '100');
    expect(mock.updateTransactions.mock.calls.map(([body]) => body.transactions.length)).toEqual([500, 500, 1]);
    expect(printed().reconciled).toBe(1001);
  });

  it('writes nothing when no transaction is cleared', async () => {
    mock.getTransactionsByAccount.mockResolvedValue({ transactions: [transactions[1], transactions[2]] });
    await reconcile('--balance', '100');
    expect(mock.updateTransactions).not.toHaveBeenCalled();
    expect(printed()).toMatchObject({ reconciled: 0, transaction_ids: [], adjustment_transaction_id: null });
  });

  it('reports what YNAB applied, not what was asked', async () => {
    mock.getTransactionsByAccount.mockResolvedValue({ transactions: manyCleared(3) });
    mock.updateTransactions.mockResolvedValue({ transaction_ids: ['t0', 't2'], transactions: [], server_knowledge: 4 });
    await reconcile('--balance', '100');
    expect(printed()).toMatchObject({ reconciled: 2, transaction_ids: ['t0', 't2'] });
  });

  it('says what was applied and that a rerun is safe when a later write fails', async () => {
    mock.getTransactionsByAccount.mockResolvedValue({ transactions: manyCleared(501) });
    mock.updateTransactions.mockImplementationOnce(async () => {
      throw { error: { id: '429', name: 'too_many_requests', detail: 'Too many requests' } };
    });
    await expectCliError(() => reconcile('--balance', '90', '--adjust'), 429);
    const first = err.mock.calls[0][0];
    expect(first.detail).toContain(`adjustment transaction ${TRANSACTION} created; 0 of 501 cleared transactions`);
    expect(first.detail).toContain('Too many requests');
    expect(first.hint).toContain('again is safe');

    err.mockClear();
    mock.updateTransactions
      .mockImplementationOnce(async (body: { transactions: { id: string }[] }) => ({
        transaction_ids: body.transactions.map((t) => t.id),
      }))
      .mockImplementationOnce(async () => {
        throw { error: { id: '500', name: 'internal_server_error', detail: 'Server error' } };
      });
    await expectCliError(() => reconcile('--balance', '100'), 500);
    expect(err.mock.calls[0][0].detail).toContain('Already applied: 500 of 501 cleared transactions marked reconciled');
  });

  it('passes the error through untouched when the first write fails', async () => {
    mock.updateTransactions.mockRejectedValue({ error: { id: '429', name: 'too_many_requests', detail: 'Slow down' } });
    await expectCliError(() => reconcile('--balance', '100'), 429);
    expect(err.mock.calls[0][0]).toMatchObject({ name: 'too_many_requests', detail: 'Slow down' });
  });

  it('refuses a balance finer than a thousandth before any request', async () => {
    await expectCliError(() => reconcile('--balance', '100.0001'), 400);
    expect(mock.getAccount).not.toHaveBeenCalled();
  });

  it('needs --balance', async () => {
    expect(await usageErrorCode('reconcile', ACCOUNT)).toBe('commander.missingMandatoryOptionValue');
    expect(mock.getAccount).not.toHaveBeenCalled();
  });
});

describe('MCP account tools', () => {
  it('mirror the five commands', () => {
    expect(accountTools.map((t) => [t.name, t.cli])).toEqual([
      ['list_accounts', 'accounts list'],
      ['get_account', 'accounts view'],
      ['create_account', 'accounts create'],
      ['list_transactions_by_account', 'accounts transactions'],
      ['reconcile_account', 'accounts reconcile'],
    ]);
  });

  it('share the CLI operations', async () => {
    mock.getAccount.mockResolvedValue(checking);
    expect(await tool('get_account').run({ account: 'checking', fields: 'id' })).toEqual({ id: ACCOUNT });
    expect(await tool('list_accounts').run({ active: true, fields: 'name' })).toEqual([{ name: 'Checking' }]);

    mock.getTransactionsByAccount.mockResolvedValue({ transactions: [], server_knowledge: 3 });
    expect(await tool('list_transactions_by_account').run({ account: ACCOUNT, lastKnowledge: 2 })).toEqual({
      transactions: [],
      server_knowledge: 3,
    });
  });

  it('validate what Commander would have: the type, the name and the balance', async () => {
    const create = tool('create_account');
    await expect(create.run({ name: 'A', type: 'piggybank', balance: 1 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(create.run({ type: 'savings', balance: 1 })).rejects.toMatchObject({ statusCode: 400 });
    await expect(create.run({ name: 'A', type: 'savings', balance: '1' })).rejects.toBeInstanceOf(YnabCliError);
    await expect(tool('reconcile_account').run({ account: ACCOUNT })).rejects.toMatchObject({ statusCode: 400 });
    expect(mock.getAccounts).not.toHaveBeenCalled();
    expect(mock.getAccount).not.toHaveBeenCalled();
  });

  it('reconcile with the same result as the command', async () => {
    mock.getAccount.mockResolvedValue(checking);
    mock.getTransactionsByAccount.mockResolvedValue({
      transactions: [{ id: 'a', cleared: 'cleared', deleted: false }],
    });
    mock.updateTransactions.mockResolvedValue({ transaction_ids: ['a'], transactions: [], server_knowledge: 4 });

    await run('reconcile', ACCOUNT, '--balance', '100');
    const fromCommand = printed();
    const fromTool = asPrinted(await tool('reconcile_account').run({ account: ACCOUNT, balance: 100 }));
    expect(fromTool).toEqual(fromCommand);

    await run('reconcile', ACCOUNT, '--balance', '90', '--dry-run');
    const dryFromTool = await tool('reconcile_account').run({ account: ACCOUNT, balance: 90, dryRun: true });
    expect(asPrinted(dryFromTool)).toEqual(printed());
    expect(asPrinted(dryFromTool).would_fail).toBe(true);
  });
});
