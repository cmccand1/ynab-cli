import type { CommanderError } from 'commander';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api-client.js', () => ({
  client: {
    getBudgetId: vi.fn(),
    getAccounts: vi.fn(),
    getCategories: vi.fn(),
    getPayees: vi.fn(),
    getTransaction: vi.fn(),
    getTransactions: vi.fn(),
    getTransactionsByAccount: vi.fn(),
    createTransaction: vi.fn(),
    createTransactions: vi.fn(),
    updateTransaction: vi.fn(),
    updateTransactions: vi.fn(),
    deleteTransaction: vi.fn(),
  },
}));

vi.mock('../lib/output.js', () => ({
  outputJson: vi.fn(),
  outputError: vi.fn(),
  toOutput: (data: unknown) => data,
}));

import { client } from '../lib/api-client.js';
import { outputError, outputJson } from '../lib/output.js';
import { transactionTools } from '../mcp/tools/transactions.js';
import { ACCOUNT, ACCOUNT_2, BUDGET, CATEGORY, CATEGORY_2, PAYEE, TRANSACTION, TRANSACTION_2 } from '../test-support/ids.js';
import { createTransactionsCommand } from './transactions.js';

const mock = client as unknown as Record<string, ReturnType<typeof vi.fn>>;
const out = outputJson as ReturnType<typeof vi.fn>;
const err = outputError as ReturnType<typeof vi.fn>;

const run = (...args: string[]) => createTransactionsCommand().parseAsync(['node', 'transactions', ...args]);
const tool = (name: string) => transactionTools.find((t) => t.name === name)!;

async function expectCliError(runIt: () => Promise<unknown>, statusCode: number) {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  await expect(runIt()).rejects.toThrow('process.exit');
  expect(err).toHaveBeenCalledWith(expect.objectContaining({ statusCode }));
  exit.mockRestore();
}

const lastBody = (fn: ReturnType<typeof vi.fn>) => fn.mock.calls.at(-1)?.[0];

/** What was printed last, as JSON would show it (dry-run bodies are wrapped to print unconverted). */
const lastPrinted = () => JSON.parse(JSON.stringify(out.mock.calls.at(-1)?.[0]));

/** The code of the usage error Commander itself raises (a missing or invalid option). */
async function usageErrorCode(...args: string[]): Promise<string> {
  const command = createTransactionsCommand();
  for (const sub of command.commands) {
    sub.exitOverride().configureOutput({ writeErr: () => {}, outputError: () => {} });
  }
  try {
    await command.parseAsync(['node', 'transactions', ...args]);
  } catch (error) {
    return (error as CommanderError).code;
  }
  return 'no error';
}

const accounts = [
  { id: ACCOUNT, name: 'Checking', type: 'checking', closed: false, deleted: false, direct_import_linked: false },
  { id: ACCOUNT_2, name: 'Linked Card', type: 'creditCard', closed: false, deleted: false, direct_import_linked: true },
];

const transaction = {
  id: TRANSACTION,
  date: '2026-03-01',
  amount: -42500,
  account_id: ACCOUNT,
  category_id: CATEGORY,
  approved: false,
  cleared: 'uncleared',
  deleted: false,
  subtransactions: [],
};

const SPLITS = JSON.stringify([
  { amount: -30, category_id: CATEGORY },
  { amount: -12.5, category_id: CATEGORY_2, memo: 'Snacks' },
]);

beforeEach(() => {
  vi.clearAllMocks();
  mock.getBudgetId.mockImplementation(async (budget?: string) => budget ?? BUDGET);
  mock.getAccounts.mockResolvedValue({ accounts, server_knowledge: 1 });
  mock.getTransaction.mockResolvedValue(transaction);
  mock.createTransaction.mockResolvedValue({ ...transaction, id: TRANSACTION_2 });
  mock.updateTransaction.mockResolvedValue(transaction);
  mock.deleteTransaction.mockResolvedValue({ ...transaction, deleted: true });
  mock.createTransactions.mockResolvedValue({
    transaction_ids: [TRANSACTION],
    duplicate_import_ids: [],
    server_knowledge: 7,
  });
  mock.updateTransactions.mockImplementation(async (body: { transactions: { id: string }[] }) => ({
    transaction_ids: body.transactions.map((t) => t.id),
    server_knowledge: 8,
  }));
});

describe('ynab transactions create', () => {
  const create = (...args: string[]) =>
    run('create', '--account', ACCOUNT, '--amount', '-42.50', '--date', '2026-03-01', ...args);

  it('sends the amount in milliunits and prints the created transaction', async () => {
    await create('--payee-name', 'Corner Cafe', '--memo', 'Lunch');
    expect(lastBody(mock.createTransaction).transaction).toEqual({
      account_id: ACCOUNT,
      date: '2026-03-01',
      amount: -42500,
      payee_id: null,
      payee_name: 'Corner Cafe',
      memo: 'Lunch',
    });
    expect(out).toHaveBeenCalledWith({ ...transaction, id: TRANSACTION_2 });
  });

  it('sends the import ID, and leaves it out when not given', async () => {
    await create('--import-id', 'cash:2026-03-01:1');
    expect(lastBody(mock.createTransaction).transaction.import_id).toBe('cash:2026-03-01:1');
    await create();
    expect(lastBody(mock.createTransaction).transaction).not.toHaveProperty('import_id');
  });

  it('refuses an import ID longer than 36 characters before any request', async () => {
    await expectCliError(() => create('--import-id', 'x'.repeat(37)), 400);
    expect(mock.createTransaction).not.toHaveBeenCalled();
  });

  it('refuses an import ID on a bank-linked account unless allowed', async () => {
    const linked = (...args: string[]) =>
      run('create', '--account', ACCOUNT_2, '--amount', '-5', '--date', '2026-03-01', '--import-id', 'x:1', ...args);
    await expectCliError(() => linked(), 409);
    expect(mock.createTransaction).not.toHaveBeenCalled();

    await linked('--allow-linked-import-id');
    expect(mock.createTransaction).toHaveBeenCalledTimes(1);
  });

  it('looks up accounts for the import-ID check only when there is an import ID', async () => {
    await create();
    expect(mock.getAccounts).not.toHaveBeenCalled();
  });

  it('creates a split in one request with --splits', async () => {
    await create('--splits', SPLITS);
    expect(lastBody(mock.createTransaction).transaction).toMatchObject({
      amount: -42500,
      category_id: null,
      subtransactions: [
        { amount: -30000, category_id: CATEGORY },
        { amount: -12500, category_id: CATEGORY_2, memo: 'Snacks' },
      ],
    });
  });

  it('refuses split lines that do not add up, and --category with --splits, before any request', async () => {
    await expectCliError(() => create('--splits', JSON.stringify([{ amount: -30 }, { amount: -10 }])), 400);
    await expectCliError(() => create('--splits', SPLITS, '--category', CATEGORY), 400);
    await expectCliError(() => create('--splits', JSON.stringify([{ amount: -42.5 }])), 400);
    expect(mock.createTransaction).not.toHaveBeenCalled();
  });

  it('prints the planned request on --dry-run and sends nothing', async () => {
    await create('--dry-run');
    expect(mock.createTransaction).not.toHaveBeenCalled();
    expect(lastPrinted()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'POST',
          path: `/plans/${BUDGET}/transactions`,
          body: { transaction: { account_id: ACCOUNT, date: '2026-03-01', amount: -42500 } },
        },
      ],
    });
  });

  it('accepts the deprecated --category-id spelling', async () => {
    await create('--category-id', CATEGORY);
    expect(lastBody(mock.createTransaction).transaction.category_id).toBe(CATEGORY);
  });

  it('runs the same operation as the create_transaction tool', async () => {
    await tool('create_transaction').run({
      account: ACCOUNT,
      amount: -42.5,
      date: '2026-03-01',
      splits: JSON.parse(SPLITS),
    });
    expect(lastBody(mock.createTransaction).transaction.subtransactions).toHaveLength(2);
  });
});

describe('ynab transactions update', () => {
  it('sends only the fields given, with "" clearing', async () => {
    await run('update', TRANSACTION, '--memo', '', '--approved');
    expect(mock.updateTransaction).toHaveBeenCalledWith(
      TRANSACTION,
      { transaction: { memo: null, approved: true } },
      undefined
    );
  });

  it('treats --approved false as unapproving', async () => {
    await run('update', TRANSACTION, '--approved', 'false');
    expect(mock.updateTransaction.mock.calls[0][1]).toEqual({ transaction: { approved: false } });
  });

  it('refuses an update with nothing to change', async () => {
    await expectCliError(() => run('update', TRANSACTION), 400);
    expect(mock.updateTransaction).not.toHaveBeenCalled();
  });
});

describe('ynab transactions delete', () => {
  it('needs --yes', async () => {
    await expectCliError(() => run('delete', TRANSACTION), 400);
    expect(mock.deleteTransaction).not.toHaveBeenCalled();
  });

  it('returns the deleted transaction', async () => {
    await run('delete', TRANSACTION, '--yes');
    expect(out).toHaveBeenCalledWith({ ...transaction, deleted: true });
  });

  it('plans the request on --dry-run without --yes', async () => {
    await run('delete', TRANSACTION, '--dry-run');
    expect(mock.deleteTransaction).not.toHaveBeenCalled();
    expect(lastPrinted()).toEqual({
      dry_run: true,
      requests: [{ method: 'DELETE', path: `/plans/${BUDGET}/transactions/${TRANSACTION}` }],
    });
  });
});

describe('ynab transactions import', () => {
  it('fails with 501 and sends nothing', async () => {
    await expectCliError(() => run('import'), 501);
    await expectCliError(() => run('import', '--budget', BUDGET), 501);
    expect(mock.getBudgetId).not.toHaveBeenCalled();
  });

  it('has no MCP tool', () => {
    expect(transactionTools.some((t) => t.cli === 'transactions import')).toBe(false);
  });
});

describe('ynab transactions split', () => {
  it('splits an unsplit transaction with one PUT', async () => {
    await run('split', TRANSACTION, '--splits', SPLITS);
    expect(mock.updateTransaction).toHaveBeenCalledWith(
      TRANSACTION,
      {
        transaction: {
          category_id: null,
          subtransactions: [
            { amount: -30000, category_id: CATEGORY },
            { amount: -12500, category_id: CATEGORY_2, memo: 'Snacks' },
          ],
        },
      },
      undefined
    );
  });

  it('names reversed signs when the lines add up to the opposite amount', async () => {
    await expectCliError(() => run('split', TRANSACTION, '--splits', JSON.stringify([{ amount: 30 }, { amount: 12.5 }])), 400);
    expect(err.mock.calls[0][0].hint).toMatch(/signs are reversed/);
  });

  it('refuses to replace an existing split without --force', async () => {
    mock.getTransaction.mockResolvedValue({
      ...transaction,
      category_id: null,
      subtransactions: [
        { id: 's1', amount: -20000, deleted: false },
        { id: 's2', amount: -22500, deleted: false },
      ],
    });
    await expectCliError(() => run('split', TRANSACTION, '--splits', SPLITS), 409);
    expect(mock.createTransaction).not.toHaveBeenCalled();

    await run('split', TRANSACTION, '--splits', SPLITS, '--force');
    expect(mock.createTransaction).toHaveBeenCalledBefore(mock.deleteTransaction);
    expect(out).toHaveBeenCalledWith(expect.objectContaining({ id: TRANSACTION_2, replaced_transaction_id: TRANSACTION }));
  });

  it('refuses an unknown field in a line, naming it', async () => {
    await expectCliError(
      () => run('split', TRANSACTION, '--splits', JSON.stringify([{ amount: -30, category: 'Food' }, { amount: -12.5 }])),
      400
    );
    expect(err.mock.calls[0][0].detail).toContain('splits[0] has an unknown field "category"');
  });
});

describe('ynab transactions batch-create and batch-update', () => {
  it('sends every transaction in one request with amounts in milliunits', async () => {
    await run(
      'batch-create',
      '--transactions',
      JSON.stringify([
        { account_id: ACCOUNT, date: '2026-03-01', amount: -21.4, payee_name: 'Corner Cafe' },
        { account_id: ACCOUNT, date: '2026-03-02', amount: 1500, payee_id: PAYEE },
      ])
    );
    expect(lastBody(mock.createTransactions)).toEqual({
      transactions: [
        { account_id: ACCOUNT, date: '2026-03-01', amount: -21400, payee_name: 'Corner Cafe' },
        { account_id: ACCOUNT, date: '2026-03-02', amount: 1500000, payee_id: PAYEE },
      ],
    });
    expect(out).toHaveBeenCalledWith({
      created: 1,
      transaction_ids: [TRANSACTION],
      duplicate_import_ids: [],
      server_knowledge: 7,
    });
  });

  it('accepts subtransactions that add up, with no category on the item', async () => {
    await run(
      'batch-create',
      '--transactions',
      JSON.stringify([
        { account_id: ACCOUNT, date: '2026-03-01', amount: -42.5, subtransactions: JSON.parse(SPLITS) },
      ])
    );
    expect(lastBody(mock.createTransactions).transactions[0]).toMatchObject({
      amount: -42500,
      category_id: null,
      subtransactions: [{ amount: -30000 }, { amount: -12500 }],
    });
  });

  it('refuses subtransactions that do not add up or come with a category', async () => {
    const item = { account_id: ACCOUNT, date: '2026-03-01', amount: -40, subtransactions: JSON.parse(SPLITS) };
    await expectCliError(() => run('batch-create', '--transactions', JSON.stringify([item])), 400);
    expect(err.mock.calls[0][0].detail).toContain('the amount of transactions[0]');

    const withCategory = { ...item, amount: -42.5, category_id: CATEGORY };
    await expectCliError(() => run('batch-create', '--transactions', JSON.stringify([withCategory])), 400);
    expect(mock.createTransactions).not.toHaveBeenCalled();
  });

  it('refuses subtransactions in a batch update, pointing at split', async () => {
    await expectCliError(
      () =>
        run('batch-update', '--transactions', JSON.stringify([{ id: TRANSACTION, subtransactions: JSON.parse(SPLITS) }])),
      400
    );
    expect(err.mock.calls[0][0].hint).toContain('ynab transactions split');
  });

  it('names subtransactions among the allowed fields when a batch-create field is unknown', async () => {
    const item = { account_id: ACCOUNT, date: '2026-03-01', amount: -5, splits: [] };
    await expectCliError(() => run('batch-create', '--transactions', JSON.stringify([item])), 400);
    expect(err.mock.calls[0][0].detail).toBe('transactions[0] has an unknown field "splits".');
    expect(err.mock.calls[0][0].hint).toMatch(/Allowed fields: .*\bimport_id\b.*\bsubtransactions\b/);
    expect(mock.createTransactions).not.toHaveBeenCalled();
  });

  it('batch-update reports what YNAB saved', async () => {
    await run('batch-update', '--transactions', JSON.stringify([{ id: TRANSACTION, approved: true }]));
    expect(out).toHaveBeenCalledWith({ updated: 1, transaction_ids: [TRANSACTION], server_knowledge: 8 });
  });
});

describe('ynab transactions approve', () => {
  it('requires IDs, a filter or --all', async () => {
    await expectCliError(() => run('approve'), 400);
    await expectCliError(() => run('approve', TRANSACTION, '--all'), 400);
    expect(mock.updateTransactions).not.toHaveBeenCalled();
  });

  it('approves the IDs given', async () => {
    await run('approve', TRANSACTION, TRANSACTION_2);
    expect(lastBody(mock.updateTransactions)).toEqual({
      transactions: [
        { id: TRANSACTION, approved: true },
        { id: TRANSACTION_2, approved: true },
      ],
    });
    expect(out).toHaveBeenCalledWith({ approved: 2, transaction_ids: [TRANSACTION, TRANSACTION_2], server_knowledge: 8 });
  });

  it('approves the unapproved transactions matching the filters, once per split parent', async () => {
    mock.getTransactionsByAccount.mockResolvedValue({
      transactions: [
        { ...transaction, date: '2026-03-01' },
        { ...transaction, id: TRANSACTION_2, approved: true },
      ],
      server_knowledge: 3,
    });
    await run('approve', '--account', ACCOUNT, '--until', '2026-03-31', '--dry-run');
    expect(mock.updateTransactions).not.toHaveBeenCalled();
    expect(out).toHaveBeenCalledWith(expect.objectContaining({ dry_run: true, approved: 1, transaction_ids: [TRANSACTION] }));
  });
});

describe('ynab transactions approve: a failure part of the way through', () => {
  const many = Array.from({ length: 501 }, (_, i) => ({ ...transaction, id: `tx-${i}` }));
  const rateLimited = { error: { id: '429', name: 'too_many_requests', detail: 'Too many requests' } };

  beforeEach(() => {
    mock.getTransactions.mockResolvedValue({ transactions: many, server_knowledge: 3 });
  });

  it('keeps the status of the request that failed, and names the last transaction approved', async () => {
    mock.updateTransactions
      .mockImplementationOnce(async (body: { transactions: { id: string }[] }) => ({
        transaction_ids: body.transactions.map((t) => t.id),
        server_knowledge: 8,
      }))
      .mockRejectedValueOnce(rateLimited);
    await expectCliError(() => run('approve', '--all'), 429);
    const error = err.mock.calls[0][0];
    expect(error.detail).toBe(
      'Approved the first 500 of 501 transactions (the last one was tx-499), then a request failed: Too many requests'
    );
    expect(error.hint).toContain('Running the same command again is safe');
    expect(error.hint).toContain('200 requests per hour');
    expect(out).not.toHaveBeenCalled();
  });

  it('passes the failure through untouched when nothing was approved yet', async () => {
    mock.updateTransactions.mockReset().mockRejectedValue(rateLimited);
    await expectCliError(() => run('approve', '--all'), 429);
    expect(err.mock.calls[0][0].detail).toBe('Too many requests');
  });
});

describe('ynab transactions find-transfers: the day window', () => {
  it('takes 0 to 3650 days and refuses more, on the command line and over MCP, before any request', async () => {
    expect(await usageErrorCode('find-transfers', TRANSACTION, '--days', '3651')).toBe('commander.invalidArgument');
    expect(await usageErrorCode('find-transfers', TRANSACTION, '--days', '-1')).toBe('commander.invalidArgument');
    await expect(tool('find_transfer_candidates').run({ id: TRANSACTION, days: 1e9 })).rejects.toMatchObject({
      statusCode: 400,
      message: 'Days must be a whole number from 0 to 3650 (got 1000000000).',
    });
    expect(mock.getTransaction).not.toHaveBeenCalled();
    expect(mock.getTransactions).not.toHaveBeenCalled();
  });
});

describe('ynab transactions search and summary', () => {
  it('search needs something to look for', async () => {
    await expectCliError(() => run('search', '--since', '2026-01-01'), 400);
    expect(mock.getTransactions).not.toHaveBeenCalled();
  });

  it('summary refuses --top 0 and find-transfers needs an ID, as usage errors', async () => {
    expect(await usageErrorCode('summary', '--top', '0')).toBe('commander.invalidArgument');
    expect(await usageErrorCode('find-transfers')).toBe('commander.missingArgument');
  });
});
