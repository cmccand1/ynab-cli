import { describe, expect, it } from 'vitest';
import { plannedWrites, withFakeApi } from '../../test-support/fake-api.js';
import { BUDGET, TRANSACTION } from '../../test-support/ids.js';
import { rawApi } from './system.js';

// `ynab api --dry-run` must list exactly the request the real run sends.
const routes = {
  [`PATCH /plans/${BUDGET}/transactions`]: { transaction_ids: [TRANSACTION], server_knowledge: 2 },
  [`DELETE /plans/${BUDGET}/transactions/${TRANSACTION}`]: { transaction: { id: TRANSACTION, deleted: true } },
};

describe('ynab api: dry run matches what is sent', () => {
  it.each([
    ['PATCH', '/plans/{plan_id}/transactions', { transactions: [{ id: TRANSACTION, amount: -21400 }] }],
    ['delete', `v1/plans/{budget_id}/transactions/${TRANSACTION}`, undefined],
  ] as const)('%s %s', async (method, path, data) => {
    const run = (dryRun: boolean) => rawApi({ method, path, data, budget: BUDGET, dryRun });
    const planned = await withFakeApi(routes, () => run(true));
    expect(planned.requests).toEqual([]);
    const real = await withFakeApi(routes, () => run(false));
    expect(real.writes).toHaveLength(1);
    expect(plannedWrites(planned.result)).toEqual(real.writes);
  });

  it('prints the answer as YNAB sent it, amounts in milliunits', async () => {
    const real = await withFakeApi(routes, () =>
      rawApi({ method: 'PATCH', path: '/plans/{plan_id}/transactions', data: { transactions: [] }, budget: BUDGET })
    );
    expect(JSON.parse(JSON.stringify(real.result))).toEqual({
      data: { transaction_ids: [TRANSACTION], server_knowledge: 2 },
    });
  });
});
