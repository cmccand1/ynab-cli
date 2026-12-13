import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT, ACCOUNT_2, BUDGET, CATEGORY, PAYEE, PAYEE_2 } from '../../test-support/ids.js';

vi.mock('../api-client.js', () => ({
  client: {
    getTransactions: vi.fn(),
    getTransactionsByAccount: vi.fn(),
    getTransactionsByCategory: vi.fn(),
    getTransactionsByPayee: vi.fn(),
    getTransactionsByMonth: vi.fn(),
    getAccounts: vi.fn(),
    getCategories: vi.fn(),
    getPayees: vi.fn(),
  },
}));

import { client } from '../api-client.js';
import { fetchTransactions, listTransactions } from './transaction-list.js';

const mocked = vi.mocked(client);

const row = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  date: '2026-11-10',
  amount: -10000,
  approved: true,
  cleared: 'cleared',
  deleted: false,
  account_id: ACCOUNT,
  payee_id: PAYEE,
  payee_name: 'Corner Cafe',
  category_id: CATEGORY,
  memo: null,
  ...extra,
});

const ROWS = [
  row('t1', { memo: 'Coffee and cake' }),
  row('t2', { account_id: ACCOUNT_2, amount: -250000, date: '2026-11-20' }),
  row('t3', { payee_id: PAYEE_2, payee_name: 'Landlord', approved: false, cleared: 'uncleared', date: '2026-12-02' }),
  row('t4', { amount: 500000, date: '2026-10-31' }),
];

const answer = { transactions: ROWS, server_knowledge: 77 };

function noRequest(): void {
  for (const fn of Object.values(mocked)) expect(fn).not.toHaveBeenCalled();
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const fn of [
    mocked.getTransactions,
    mocked.getTransactionsByAccount,
    mocked.getTransactionsByCategory,
    mocked.getTransactionsByPayee,
    mocked.getTransactionsByMonth,
  ]) {
    fn.mockResolvedValue(answer as never);
  }
});

const ids = async (filters: Parameters<typeof fetchTransactions>[0]) =>
  (await fetchTransactions(filters)).transactions.map((t) => t.id);

describe('fetchTransactions: which request is sent', () => {
  it('lists the whole budget when nothing scopes it, passing since, until and type to the API', async () => {
    await fetchTransactions({ budget: BUDGET, since: '2026-11-01', until: '2026-11-30', type: 'unapproved' });
    expect(mocked.getTransactions).toHaveBeenCalledWith({
      budgetId: BUDGET,
      sinceDate: '2026-11-01',
      untilDate: '2026-11-30',
      type: 'unapproved',
      lastKnowledgeOfServer: undefined,
    });
  });

  it('scopes by account', async () => {
    await fetchTransactions({ account: ACCOUNT });
    expect(mocked.getTransactionsByAccount).toHaveBeenCalledWith(ACCOUNT, expect.any(Object));
    expect(mocked.getTransactions).not.toHaveBeenCalled();
  });

  it('scopes by month when the month is the only scope', async () => {
    await fetchTransactions({ month: '2026-11' });
    expect(mocked.getTransactionsByMonth).toHaveBeenCalledWith('2026-11-01', expect.any(Object));
  });

  it('prefers category, then payee, then account, and applies the others to the rows', async () => {
    expect(await ids({ category: CATEGORY, payee: PAYEE, account: ACCOUNT })).toEqual(['t1', 't4']);
    expect(mocked.getTransactionsByCategory).toHaveBeenCalledWith(CATEGORY, expect.any(Object));
    expect(mocked.getTransactionsByPayee).not.toHaveBeenCalled();
    expect(mocked.getTransactionsByAccount).not.toHaveBeenCalled();

    vi.clearAllMocks();
    mocked.getTransactionsByPayee.mockResolvedValue(answer as never);
    expect(await ids({ payee: PAYEE, account: ACCOUNT_2 })).toEqual(['t2']);
    expect(mocked.getTransactionsByPayee).toHaveBeenCalledWith(PAYEE, expect.any(Object));
  });

  it('turns the month into a date range when another scope takes the request', async () => {
    expect(await ids({ account: ACCOUNT, month: '2026-11' })).toEqual(['t1', 't2']);
    expect(mocked.getTransactionsByAccount).toHaveBeenCalledWith(
      ACCOUNT,
      expect.objectContaining({ sinceDate: '2026-11-01', untilDate: '2026-11-30' })
    );
    expect(mocked.getTransactionsByMonth).not.toHaveBeenCalled();
  });

  it('keeps the narrower of the month and an explicit since or until', async () => {
    await fetchTransactions({ account: ACCOUNT, month: '2026-11', since: '2026-11-15', until: '2026-12-31' });
    expect(mocked.getTransactionsByAccount).toHaveBeenCalledWith(
      ACCOUNT,
      expect.objectContaining({ sinceDate: '2026-11-15', untilDate: '2026-11-30' })
    );
  });

  it('resolves names to IDs before the request', async () => {
    mocked.getAccounts.mockResolvedValue({
      accounts: [{ id: ACCOUNT_2, name: 'Savings', closed: false, deleted: false }],
      server_knowledge: 1,
    } as never);
    await fetchTransactions({ account: 'Savings', budget: BUDGET });
    expect(mocked.getAccounts).toHaveBeenCalledWith(BUDGET);
    expect(mocked.getTransactionsByAccount).toHaveBeenCalledWith(ACCOUNT_2, expect.any(Object));
  });
});

describe('fetchTransactions: filters applied to the rows', () => {
  it('filters by approved, cleared and signed amounts', async () => {
    expect(await ids({ approved: false })).toEqual(['t3']);
    expect(await ids({ approved: 'true' })).toEqual(['t1', 't2', 't4']);
    expect(await ids({ cleared: 'uncleared,reconciled' })).toEqual(['t3']);
    expect(await ids({ maxAmount: -100 })).toEqual(['t2']);
    expect(await ids({ minAmount: 0 })).toEqual(['t4']);
  });

  it('still accepts the old status spelling', async () => {
    expect(await ids({ status: 'uncleared' })).toEqual(['t3']);
  });

  it('matches memo and payee name as case-insensitive substrings, and amount exactly', async () => {
    expect(await ids({ memo: 'COFFEE' })).toEqual(['t1']);
    expect(await ids({ payeeName: 'land' })).toEqual(['t3']);
    expect(await ids({ amount: -250 })).toEqual(['t2']);
  });
});

describe('fetchTransactions: bad input fails before any request', () => {
  it.each([
    ['an impossible date', { since: '2026-02-30' }],
    ['a date in another format', { until: '11/30/2026' }],
    ['a bad month', { month: 'November' }],
    ['since after until', { since: '2026-12-01', until: '2026-11-01' }],
    ['a since date after the month', { month: '2026-11', since: '2026-12-01' }],
    ['an until date before the month', { month: '2026-11', until: '2026-10-31', account: ACCOUNT }],
    ['an unknown cleared status', { cleared: 'pending' }],
    ['an approved value that is not a boolean', { approved: 'yes' }],
    ['an unknown type', { type: 'pending' }],
    ['only unapproved and only approved at once', { type: 'unapproved', approved: true }],
    ['the same, with the approved filter as text', { type: 'unapproved', approved: 'TRUE' }],
    ['a minimum above the maximum', { minAmount: 10, maxAmount: 5 }],
    ['an empty account', { account: ' ' }],
  ])('%s', async (_what, filters) => {
    await expect(fetchTransactions(filters)).rejects.toMatchObject({ statusCode: 400 });
    noRequest();
  });
});

describe('fetchTransactions: type and approved together', () => {
  it('refuses only the pair that excludes each other, and says what to pass instead', async () => {
    await expect(fetchTransactions({ type: 'unapproved', approved: true })).rejects.toMatchObject({
      message: 'The type "unapproved" and the approved filter "true" exclude each other, so nothing can match.',
      hint: 'Pass one of them: --type unapproved (the same as --approved false), or --approved true.',
    });
    noRequest();
  });

  it.each([
    ['unapproved twice over', { type: 'unapproved', approved: false }],
    ['uncategorized and approved', { type: 'uncategorized', approved: true }],
    ['uncategorized and unapproved', { type: 'uncategorized', approved: 'false' }],
  ])('allows %s', async (_what, filters) => {
    await expect(fetchTransactions({ budget: BUDGET, ...filters })).resolves.toBeDefined();
  });
});

describe('fetchTransactions: a month and a date that cannot both hold', () => {
  it('says which date falls outside which month', async () => {
    await expect(fetchTransactions({ month: '2026-11', since: '2026-12-01' })).rejects.toMatchObject({
      message: 'The since date 2026-12-01 is after the month 2026-11 ends, so nothing can match.',
    });
    await expect(fetchTransactions({ month: '2026-11-01', until: '2026-10-31' })).rejects.toMatchObject({
      message: 'The until date 2026-10-31 is before the month 2026-11 starts, so nothing can match.',
    });
    noRequest();
  });

  it('still accepts dates on the edges of the month', async () => {
    await fetchTransactions({ account: ACCOUNT, month: '2026-11', since: '2026-11-30', until: '2026-11-30' });
    await fetchTransactions({ account: ACCOUNT, month: '2026-11', since: '2026-10-01', until: '2026-11-01' });
    expect(mocked.getTransactionsByAccount).toHaveBeenCalledTimes(2);
  });
});

describe('listTransactions', () => {
  it('returns a bare array, shaped by fields and limit', async () => {
    expect(await listTransactions({ fields: 'id,amount', limit: 2 })).toEqual([
      { id: 't1', amount: -10000 },
      { id: 't2', amount: -250000 },
    ]);
  });

  it('returns the rows with server_knowledge on a delta request', async () => {
    const result = await listTransactions({ lastKnowledge: 50, fields: 'id' });
    expect(result).toEqual({ transactions: [{ id: 't1' }, { id: 't2' }, { id: 't3' }, { id: 't4' }], server_knowledge: 77 });
    expect(mocked.getTransactions).toHaveBeenCalledWith(expect.objectContaining({ lastKnowledgeOfServer: 50 }));
  });

  it('refuses a limit on a delta before any request', async () => {
    await expect(listTransactions({ lastKnowledge: 50, limit: 5 })).rejects.toMatchObject({ statusCode: 400 });
    noRequest();
  });
});
