import { describe, expect, it } from 'vitest';
import { plannedWrites, withFakeApi } from '../../test-support/fake-api.js';
import { BUDGET, CATEGORY, PAYEE, PAYEE_2 } from '../../test-support/ids.js';
import { createPayee, deletePayee, updatePayee } from './payees.js';

// The real client and SDK against a stand-in API: a dry run must list exactly the writes
// the real run sends.
const routes = {
  [`POST /plans/${BUDGET}/payees`]: { payee: { id: PAYEE, name: 'Corner Cafe' }, server_knowledge: 1 },
  [`PATCH /plans/${BUDGET}/payees/*`]: { payee: { id: PAYEE, name: 'Corner Cafe' }, server_knowledge: 1 },
  [`DELETE /plans/${BUDGET}/payees/*`]: { payee: { id: PAYEE_2, deleted: true }, server_knowledge: 1 },
};

async function expectDryRunMatches(op: (dryRun: boolean) => Promise<unknown>) {
  const planned = await withFakeApi(routes, () => op(true));
  expect(planned.writes).toEqual([]);
  const real = await withFakeApi(routes, () => op(false));
  expect(real.writes.length).toBeGreaterThan(0);
  expect(plannedWrites(planned.result)).toEqual(real.writes);
}

describe('payee writes: dry run matches what is sent', () => {
  it('create', () => expectDryRunMatches((dryRun) => createPayee({ name: 'Corner Cafe', budget: BUDGET, dryRun })));

  it('update', () =>
    expectDryRunMatches((dryRun) =>
      updatePayee({
        payee: PAYEE,
        name: 'Corner Cafe',
        hidden: false,
        categorization: 'fixed',
        defaultCategory: CATEGORY,
        budget: BUDGET,
        dryRun,
      })
    ));

  it('delete with a replacement', () =>
    expectDryRunMatches((dryRun) =>
      deletePayee({ payee: PAYEE_2, replacement: PAYEE, yes: true, budget: BUDGET, dryRun })
    ));
});
