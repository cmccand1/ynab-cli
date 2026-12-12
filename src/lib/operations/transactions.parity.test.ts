import { describe, expect, it } from 'vitest';
import { plannedWrites, withFakeApi, type RecordedRequest } from '../../test-support/fake-api.js';
import {
  ACCOUNT,
  ACCOUNT_2,
  BUDGET,
  CATEGORY,
  CATEGORY_2,
  PAYEE,
  TRANSACTION,
  TRANSACTION_2,
} from '../../test-support/ids.js';
import {
  approveTransactions,
  batchCreateTransactions,
  batchUpdateTransactions,
  createTransaction,
  deleteTransaction,
  splitTransaction,
  updateTransaction,
} from './transactions.js';

// The real client and SDK against a stand-in API: a dry run must list exactly the writes
// the real run sends.
const transaction = {
  id: TRANSACTION,
  date: '2026-03-01',
  amount: -42500,
  memo: 'Groceries',
  cleared: 'cleared',
  approved: false,
  flag_color: null,
  account_id: ACCOUNT,
  account_name: 'Checking',
  payee_id: PAYEE,
  payee_name: 'Grocer',
  category_id: CATEGORY,
  deleted: false,
  subtransactions: [],
};

const alreadySplit = {
  ...transaction,
  category_id: null,
  subtransactions: [
    { id: 's1', transaction_id: TRANSACTION, amount: -20000, deleted: false },
    { id: 's2', transaction_id: TRANSACTION, amount: -22500, deleted: false },
  ],
};

const savedIds = (request: RecordedRequest) =>
  (request.body as { transactions: { id?: string }[] }).transactions.map((t, i) => t.id ?? `new-${i}`);

function routes(existing: unknown = transaction) {
  return {
    [`GET /plans/${BUDGET}/accounts`]: {
      accounts: [
        { id: ACCOUNT, name: 'Checking', type: 'checking', closed: false, deleted: false, direct_import_linked: false },
      ],
      server_knowledge: 1,
    },
    [`GET /plans/${BUDGET}/categories`]: {
      category_groups: [
        {
          id: 'g1',
          name: 'Everyday',
          hidden: false,
          deleted: false,
          categories: [
            { id: CATEGORY, name: 'Groceries', hidden: false, deleted: false },
            { id: CATEGORY_2, name: 'Household', hidden: false, deleted: false },
          ],
        },
      ],
      server_knowledge: 1,
    },
    [`GET /plans/${BUDGET}/transactions/${TRANSACTION}`]: { transaction: existing },
    [`GET /plans/${BUDGET}/accounts/${ACCOUNT}/transactions`]: {
      transactions: [transaction, { ...transaction, id: TRANSACTION_2, approved: true }],
      server_knowledge: 2,
    },
    [`POST /plans/${BUDGET}/transactions`]: (request: RecordedRequest) => {
      const body = request.body as { transaction?: unknown; transactions?: unknown[] };
      return body.transactions
        ? { transaction_ids: savedIds(request), duplicate_import_ids: [], server_knowledge: 3 }
        : { transaction_ids: [TRANSACTION_2], transaction: { ...transaction, id: TRANSACTION_2 }, server_knowledge: 3 };
    },
    [`PUT /plans/${BUDGET}/transactions/${TRANSACTION}`]: { transaction, server_knowledge: 4 },
    [`PATCH /plans/${BUDGET}/transactions`]: (request: RecordedRequest) => ({
      transaction_ids: savedIds(request),
      transactions: [],
      server_knowledge: 5,
    }),
    [`DELETE /plans/${BUDGET}/transactions/${TRANSACTION}`]: { transaction: { ...transaction, deleted: true } },
  };
}

async function expectDryRunMatches(
  apiRoutes: ReturnType<typeof routes>,
  op: (dryRun: boolean) => Promise<unknown>,
  expected: string[]
) {
  const planned = await withFakeApi(apiRoutes, () => op(true));
  expect(planned.writes).toEqual([]);
  const real = await withFakeApi(apiRoutes, () => op(false));
  expect(real.writes.map((w) => w.method)).toEqual(expected);
  expect(plannedWrites(planned.result)).toEqual(real.writes);
}

const SPLITS = [
  { amount: -30, category_id: CATEGORY },
  { amount: -12.5, category_id: CATEGORY_2, memo: 'Soap' },
];

describe('transaction writes: dry run matches what is sent', () => {
  it('create, with names looked up', () =>
    expectDryRunMatches(
      routes(),
      (dryRun) =>
        createTransaction({
          account: 'Checking',
          amount: -42.5,
          date: '2026-03-01',
          payeeName: 'Grocer',
          category: 'Groceries',
          cleared: 'cleared',
          importId: 'grocer:2026-03-01:1',
          budget: BUDGET,
          dryRun,
        }),
      ['POST']
    ));

  it('create as a split', () =>
    expectDryRunMatches(
      routes(),
      (dryRun) =>
        createTransaction({ account: ACCOUNT, amount: -42.5, date: '2026-03-01', splits: SPLITS, budget: BUDGET, dryRun }),
      ['POST']
    ));

  it('update', () =>
    expectDryRunMatches(
      routes(),
      (dryRun) =>
        updateTransaction({ id: TRANSACTION, memo: '', category: 'Household', flagColor: 'red', budget: BUDGET, dryRun }),
      ['PUT']
    ));

  it('delete', () =>
    expectDryRunMatches(
      routes(),
      (dryRun) => deleteTransaction({ id: TRANSACTION, yes: true, budget: BUDGET, dryRun }),
      ['DELETE']
    ));

  it('split an unsplit transaction', () =>
    expectDryRunMatches(
      routes(),
      (dryRun) => splitTransaction({ id: TRANSACTION, splits: SPLITS, budget: BUDGET, dryRun }),
      ['PUT']
    ));

  it('replace an existing split: create the copy, then delete the original', () =>
    expectDryRunMatches(
      routes(alreadySplit),
      (dryRun) => splitTransaction({ id: TRANSACTION, splits: SPLITS, force: true, budget: BUDGET, dryRun }),
      ['POST', 'DELETE']
    ));

  it('batch-update', () =>
    expectDryRunMatches(
      routes(),
      (dryRun) =>
        batchUpdateTransactions({
          transactions: [
            { id: TRANSACTION, approved: true, amount: -40 },
            { import_id: 'grocer:2026-03-01:1', payee_name: 'Grocer Inc' },
          ],
          budget: BUDGET,
          dryRun,
        }),
      ['PATCH']
    ));

  it('batch-create, including a split', () =>
    expectDryRunMatches(
      routes(),
      (dryRun) =>
        batchCreateTransactions({
          transactions: [
            { account_id: ACCOUNT, date: '2026-03-01', amount: -21.4, payee_name: 'Corner Cafe', import_id: 'c:1' },
            { account_id: ACCOUNT_2, date: '2026-03-02', amount: -42.5, subtransactions: SPLITS },
          ],
          budget: BUDGET,
          dryRun,
        }),
      ['POST']
    ));

  it('approve by IDs', () =>
    expectDryRunMatches(
      routes(),
      (dryRun) => approveTransactions({ ids: [TRANSACTION, TRANSACTION_2], budget: BUDGET, dryRun }),
      ['PATCH']
    ));

  it('approve by filter: only the unapproved ones', async () => {
    await expectDryRunMatches(
      routes(),
      (dryRun) => approveTransactions({ account: ACCOUNT, budget: BUDGET, dryRun }),
      ['PATCH']
    );
    const real = await withFakeApi(routes(), () => approveTransactions({ account: ACCOUNT, budget: BUDGET }));
    expect(real.result).toEqual({ approved: 1, transaction_ids: [TRANSACTION], server_knowledge: 5 });
  });
});
