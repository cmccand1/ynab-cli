import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { plannedWrites, withFakeApi, type RecordedRequest } from '../../test-support/fake-api.js';
import { ACCOUNT, ACCOUNT_2, BUDGET, CATEGORY, PAYEE, TRANSACTION } from '../../test-support/ids.js';
import { YnabCliError } from '../errors.js';
import { createAccount, reconcileAccount } from './accounts.js';

// The real client and SDK against a stand-in API: a dry run must list exactly the writes
// the real run sends.
const account = {
  id: ACCOUNT,
  name: 'Checking',
  type: 'checking',
  on_budget: true,
  closed: false,
  balance: 150000,
  cleared_balance: 100000,
  uncleared_balance: 50000,
  transfer_payee_id: PAYEE,
  deleted: false,
};

const transaction = (id: string, cleared: string) => ({
  id,
  date: '2026-03-01',
  amount: -5000,
  cleared,
  approved: true,
  account_id: ACCOUNT,
  account_name: 'Checking',
  deleted: false,
  subtransactions: [],
});

/** IDs shaped like YNAB's, so a request carrying them looks like the real thing */
const transactionId = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

function routesWith(transactions: unknown[]) {
  return {
    [`GET /plans/${BUDGET}/accounts`]: { accounts: [account], server_knowledge: 1 },
    [`POST /plans/${BUDGET}/accounts`]: { account: { ...account, id: ACCOUNT_2, name: 'Emergency Fund' } },
    [`GET /plans/${BUDGET}/accounts/${ACCOUNT}`]: { account },
    [`GET /plans/${BUDGET}/accounts/${ACCOUNT}/transactions`]: { transactions, server_knowledge: 1 },
    [`GET /plans/${BUDGET}/categories`]: {
      category_groups: [
        {
          id: 'internal',
          name: 'Internal Master Category',
          hidden: false,
          deleted: false,
          categories: [{ id: CATEGORY, name: 'Inflow: Ready to Assign', hidden: false, deleted: false }],
        },
      ],
      server_knowledge: 1,
    },
    [`POST /plans/${BUDGET}/transactions`]: {
      transaction_ids: [TRANSACTION],
      transaction: transaction(TRANSACTION, 'reconciled'),
      server_knowledge: 2,
    },
    [`PATCH /plans/${BUDGET}/transactions`]: (request: RecordedRequest) => ({
      transaction_ids: (request.body as { transactions: { id: string }[] }).transactions.map((t) => t.id),
      transactions: [],
      server_knowledge: 3,
    }),
  };
}

const fewTransactions = [
  transaction(transactionId(1), 'cleared'),
  transaction(transactionId(2), 'uncleared'),
  transaction(transactionId(3), 'reconciled'),
  transaction(transactionId(4), 'cleared'),
];

async function expectDryRunMatches(
  routes: ReturnType<typeof routesWith>,
  op: (dryRun: boolean) => Promise<unknown>,
  expected: string[]
) {
  const planned = await withFakeApi(routes, () => op(true));
  expect(planned.writes).toEqual([]);
  const real = await withFakeApi(routes, () => op(false));
  expect(real.writes.map((w) => w.method)).toEqual(expected);
  expect(plannedWrites(planned.result)).toEqual(real.writes);
}

beforeEach(() => {
  // The adjustment is dated today: keep both runs on the same day
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 2, 15, 12) });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('account writes: dry run matches what is sent', () => {
  it('create', () =>
    expectDryRunMatches(
      routesWith([]),
      (dryRun) => createAccount({ name: 'Emergency Fund', type: 'savings', balance: 2500.5, budget: BUDGET, dryRun }),
      ['POST']
    ));

  it('reconcile when the balance matches', () =>
    expectDryRunMatches(
      routesWith(fewTransactions),
      (dryRun) => reconcileAccount({ account: ACCOUNT, balance: 100, budget: BUDGET, dryRun }),
      ['PATCH']
    ));

  it('reconcile with an adjustment: the adjustment, then the marking', () =>
    expectDryRunMatches(
      routesWith(fewTransactions),
      (dryRun) => reconcileAccount({ account: 'Checking', balance: 87.66, adjust: true, budget: BUDGET, dryRun }),
      ['POST', 'PATCH']
    ));

  it('reconcile with an adjustment and more transactions than one request carries', () =>
    expectDryRunMatches(
      routesWith(Array.from({ length: 501 }, (_unused, i) => transaction(transactionId(i + 1), 'cleared'))),
      (dryRun) => reconcileAccount({ account: ACCOUNT, balance: 120, adjust: true, budget: BUDGET, dryRun }),
      ['POST', 'PATCH', 'PATCH']
    ));

  it('reconcile with nothing cleared and nothing to adjust sends nothing either way', async () => {
    const routes = routesWith([transaction(transactionId(2), 'uncleared')]);
    const planned = await withFakeApi(routes, () =>
      reconcileAccount({ account: ACCOUNT, balance: 100, budget: BUDGET, dryRun: true })
    );
    const real = await withFakeApi(routes, () => reconcileAccount({ account: ACCOUNT, balance: 100, budget: BUDGET }));
    expect(plannedWrites(planned.result)).toEqual([]);
    expect(real.writes).toEqual([]);
  });

  it('reconcile on a mismatch without an adjustment: the dry run plans nothing, the real run sends nothing', async () => {
    const writes: RecordedRequest[] = [];
    const record = (request: RecordedRequest) => {
      writes.push(request);
      return { transaction_ids: [], server_knowledge: 2 };
    };
    const routes = {
      ...routesWith(fewTransactions),
      [`POST /plans/${BUDGET}/transactions`]: record,
      [`PATCH /plans/${BUDGET}/transactions`]: record,
    };

    const planned = await withFakeApi(routes, () =>
      reconcileAccount({ account: ACCOUNT, balance: 90, budget: BUDGET, dryRun: true })
    );
    expect(plannedWrites(planned.result)).toEqual([]);
    expect(planned.result).toMatchObject({ would_fail: true, difference_amount: -10000 });

    const real = withFakeApi(routes, () => reconcileAccount({ account: ACCOUNT, balance: 90, budget: BUDGET }));
    await expect(real).rejects.toBeInstanceOf(YnabCliError);
    await expect(real).rejects.toMatchObject({ statusCode: 409 });
    expect(writes).toEqual([]);
  });
});
