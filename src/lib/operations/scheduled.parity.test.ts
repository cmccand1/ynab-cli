import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { plannedWrites, withFakeApi, type RecordedRequest } from '../../test-support/fake-api.js';
import { ACCOUNT, BUDGET, CATEGORY, PAYEE, SCHEDULED } from '../../test-support/ids.js';
import { createScheduledTransaction, deleteScheduledTransaction, updateScheduledTransaction } from './scheduled.js';

// The real client and SDK against a stand-in API: a dry run must list exactly the writes
// the real run sends.
const schedule = (over: Record<string, unknown> = {}) => ({
  id: SCHEDULED,
  date_first: '2026-07-01',
  date_next: '2026-07-01',
  frequency: 'monthly',
  amount: -18990,
  memo: 'Streaming',
  flag_color: 'blue',
  account_id: ACCOUNT,
  account_name: 'Checking',
  payee_id: PAYEE,
  payee_name: 'Streamer',
  category_id: CATEGORY,
  category_name: 'Subscriptions',
  deleted: false,
  subtransactions: [],
  ...over,
});

function routes(existing: ReturnType<typeof schedule>) {
  let deleted = false;
  return {
    [`GET /plans/${BUDGET}/accounts`]: {
      accounts: [{ id: ACCOUNT, name: 'Checking', type: 'checking', closed: false, deleted: false }],
      server_knowledge: 1,
    },
    [`GET /plans/${BUDGET}/scheduled_transactions/${SCHEDULED}`]: () => ({
      scheduled_transaction: { ...existing, deleted },
    }),
    [`POST /plans/${BUDGET}/scheduled_transactions`]: (request: RecordedRequest) => ({
      scheduled_transaction: { ...existing, ...(request.body as { scheduled_transaction: object }).scheduled_transaction },
    }),
    [`PUT /plans/${BUDGET}/scheduled_transactions/${SCHEDULED}`]: (request: RecordedRequest) => ({
      scheduled_transaction: { ...existing, ...(request.body as { scheduled_transaction: object }).scheduled_transaction },
    }),
    [`DELETE /plans/${BUDGET}/scheduled_transactions/${SCHEDULED}`]: () => {
      deleted = true;
      return { scheduled_transaction: { ...existing, deleted: true } };
    },
  };
}

async function expectDryRunMatches(
  existing: ReturnType<typeof schedule>,
  op: (dryRun: boolean) => Promise<unknown>,
  expected: string[]
) {
  const planned = await withFakeApi(routes(existing), () => op(true));
  expect(planned.writes).toEqual([]);
  const real = await withFakeApi(routes(existing), () => op(false));
  expect(real.writes.map((w) => w.method)).toEqual(expected);
  expect(plannedWrites(planned.result)).toEqual(real.writes);
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 5, 15, 12) });
});

afterEach(() => {
  vi.useRealTimers();
});

describe('scheduled writes: dry run matches what is sent', () => {
  it('create, with the account looked up by name', () =>
    expectDryRunMatches(
      schedule(),
      (dryRun) =>
        createScheduledTransaction({
          account: 'Checking',
          date: '2026-07-01',
          amount: -18.99,
          frequency: 'monthly',
          payeeName: 'Streamer',
          memo: 'Streaming',
          budget: BUDGET,
          dryRun,
        }),
      ['POST']
    ));

  it('update: the whole record merged with the changes', () =>
    expectDryRunMatches(
      schedule(),
      (dryRun) => updateScheduledTransaction({ id: SCHEDULED, amount: -21, memo: '', budget: BUDGET, dryRun }),
      ['PUT']
    ));

  it('delete', () =>
    expectDryRunMatches(
      schedule(),
      (dryRun) => deleteScheduledTransaction({ id: SCHEDULED, yes: true, budget: BUDGET, dryRun }),
      ['DELETE']
    ));

  it('delete of a schedule whose first date has passed: the date reset, then the delete', () =>
    expectDryRunMatches(
      schedule({ date_first: '2025-05-01', date_next: '2026-07-01' }),
      (dryRun) => deleteScheduledTransaction({ id: SCHEDULED, yes: true, budget: BUDGET, dryRun }),
      ['PUT', 'DELETE']
    ));
});
