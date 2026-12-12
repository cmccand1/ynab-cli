import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api-client.js', () => ({
  client: {
    getBudgetId: vi.fn(),
    getPayees: vi.fn(),
    getPayee: vi.fn(),
    createPayee: vi.fn(),
    updatePayee: vi.fn(),
    deletePayee: vi.fn(),
    getPayeeLocations: vi.fn(),
    getPayeeLocationsByPayee: vi.fn(),
    getPayeeLocation: vi.fn(),
    getCategories: vi.fn(),
    getTransactionsByPayee: vi.fn(),
  },
}));

vi.mock('../lib/output.js', () => ({
  outputJson: vi.fn(),
  outputError: vi.fn(),
  toOutput: (data: unknown) => data,
}));

import { client } from '../lib/api-client.js';
import { outputError, outputJson } from '../lib/output.js';
import { payeeTools } from '../mcp/tools/payees.js';
import { BUDGET, CATEGORY, PAYEE, PAYEE_2 } from '../test-support/ids.js';
import { createPayeesCommand } from './payees.js';

const mock = client as unknown as Record<string, ReturnType<typeof vi.fn>>;
const out = outputJson as ReturnType<typeof vi.fn>;
const err = outputError as ReturnType<typeof vi.fn>;

const run = (...args: string[]) => createPayeesCommand().parseAsync(['node', 'payees', ...args]);
const tool = (name: string) => payeeTools.find((t) => t.name === name)!;

async function expectCliError(runIt: () => Promise<unknown>, statusCode: number) {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  await expect(runIt()).rejects.toThrow('process.exit');
  expect(err).toHaveBeenCalledWith(expect.objectContaining({ statusCode }));
  exit.mockRestore();
}

const payees = [
  { id: PAYEE, name: 'Corner Cafe', deleted: false },
  { id: PAYEE_2, name: 'Old Cafe', deleted: false },
  { id: 'gone', name: 'Gone', deleted: true },
];

beforeEach(() => {
  vi.clearAllMocks();
  mock.getBudgetId.mockResolvedValue(BUDGET);
  mock.getPayees.mockResolvedValue({ payees, server_knowledge: 9 });
});

describe('ynab payees list', () => {
  it('prints a bare array, and drops deleted payees with --active', async () => {
    await run('list');
    expect(out).toHaveBeenLastCalledWith(payees);

    await run('list', '--active', '--fields', 'id,name', '--limit', '1');
    expect(out).toHaveBeenLastCalledWith([{ id: PAYEE, name: 'Corner Cafe' }]);
  });

  it('leaves hidden payees out with --active, as it does closed accounts and hidden categories', async () => {
    mock.getPayees.mockResolvedValue({
      payees: [
        { id: PAYEE, name: 'Corner Cafe', deleted: false, hidden: false },
        { id: PAYEE_2, name: 'Old Cafe', deleted: false, hidden: true },
      ],
      server_knowledge: 9,
    });
    await run('list', '--active', '--fields', 'name');
    expect(out).toHaveBeenLastCalledWith([{ name: 'Corner Cafe' }]);
    await run('list', '--fields', 'name');
    expect(out).toHaveBeenLastCalledWith([{ name: 'Corner Cafe' }, { name: 'Old Cafe' }]);
    expect(await tool('list_payees').run({ active: true, fields: 'name' })).toEqual([{ name: 'Corner Cafe' }]);
  });

  it('wraps the rows with server_knowledge on a delta request', async () => {
    await run('list', '--last-knowledge', '5');
    expect(mock.getPayees).toHaveBeenCalledWith(undefined, 5);
    expect(out).toHaveBeenCalledWith({ payees, server_knowledge: 9 });
  });

  it('refuses --limit with --last-knowledge before any request', async () => {
    await expectCliError(() => run('list', '--last-knowledge', '5', '--limit', '1'), 400);
    expect(mock.getPayees).not.toHaveBeenCalled();
  });

  it('names the available fields when --fields has an unknown one', async () => {
    await expectCliError(() => run('list', '--fields', 'id,nmae'), 400);
    expect(err.mock.calls[0][0].detail).toContain('nmae');
    expect(err.mock.calls[0][0].detail).toContain('name');
  });
});

describe('ynab payees view', () => {
  it('uses an ID as given and looks a name up', async () => {
    mock.getPayee.mockResolvedValue(payees[0]);
    await run('view', PAYEE);
    expect(mock.getPayees).not.toHaveBeenCalled();
    expect(mock.getPayee).toHaveBeenCalledWith(PAYEE, undefined);

    await run('view', 'corner cafe');
    expect(mock.getPayee).toHaveBeenLastCalledWith(PAYEE, undefined);
  });

  it('fails with not-found and a pointer to the list command for an unknown name', async () => {
    await expectCliError(() => run('view', 'Nobody'), 404);
    expect(err.mock.calls[0][0].hint).toContain('ynab payees list');
  });

  it('refuses an empty --fields before any request, for a payee and for a location', async () => {
    for (const fields of ['', ',']) {
      await expectCliError(() => run('view', 'Corner Cafe', '--fields', fields), 400);
      await expectCliError(() => run('location', 'l1', '--fields', fields), 400);
    }
    expect(err.mock.lastCall![0].detail).toContain('--fields is empty');
    expect(mock.getPayees).not.toHaveBeenCalled();
    expect(mock.getPayee).not.toHaveBeenCalled();
    expect(mock.getPayeeLocation).not.toHaveBeenCalled();
  });
});

describe('ynab payees create', () => {
  it('creates a payee with a trimmed name', async () => {
    mock.createPayee.mockResolvedValue({ id: PAYEE, name: 'Corner Cafe' });
    await run('create', '--name', '  Corner Cafe ');
    expect(mock.createPayee).toHaveBeenCalledWith({ payee: { name: 'Corner Cafe' } }, undefined);
    expect(out).toHaveBeenCalledWith({ id: PAYEE, name: 'Corner Cafe' });
  });

  it('refuses an empty name', async () => {
    await expectCliError(() => run('create', '--name', '  '), 400);
    expect(mock.createPayee).not.toHaveBeenCalled();
  });

  it('writes nothing on --dry-run and shows the request', async () => {
    await run('create', '--name', 'Corner Cafe', '--dry-run');
    expect(mock.createPayee).not.toHaveBeenCalled();
    const result = JSON.parse(JSON.stringify(out.mock.calls[0][0]));
    expect(result).toEqual({
      dry_run: true,
      requests: [{ method: 'POST', path: `/plans/${BUDGET}/payees`, body: { payee: { name: 'Corner Cafe' } } }],
    });
  });
});

describe('ynab payees update', () => {
  it('needs at least one change', async () => {
    await expectCliError(() => run('update', PAYEE), 400);
    expect(mock.updatePayee).not.toHaveBeenCalled();
  });

  it('renames, hides and unhides', async () => {
    await run('update', PAYEE, '--name', 'New', '--hidden');
    expect(mock.updatePayee).toHaveBeenLastCalledWith(PAYEE, { payee: { name: 'New', hidden: true } }, undefined);

    await run('update', PAYEE, '--hidden', 'false');
    expect(mock.updatePayee).toHaveBeenLastCalledWith(PAYEE, { payee: { hidden: false } }, undefined);
  });

  it('resolves --default-category by name and clears it with ""', async () => {
    mock.getCategories.mockResolvedValue({
      category_groups: [{ id: 'g', name: 'Bills', deleted: false, categories: [{ id: CATEGORY, name: 'Rent', deleted: false, hidden: false }] }],
    });
    await run('update', PAYEE, '--categorization', 'fixed', '--default-category', 'Rent');
    expect(mock.updatePayee).toHaveBeenLastCalledWith(
      PAYEE,
      { payee: { categorization: 'fixed', default_category_id: CATEGORY } },
      undefined
    );

    await run('update', PAYEE, '--default-category', '');
    expect(mock.updatePayee).toHaveBeenLastCalledWith(PAYEE, { payee: { default_category_id: null } }, undefined);
  });
});

describe('ynab payees delete', () => {
  it('needs --yes and says so', async () => {
    await expectCliError(() => run('delete', PAYEE), 400);
    expect(err.mock.calls[0][0].hint).toContain('--yes');
    expect(mock.deletePayee).not.toHaveBeenCalled();
  });

  it('deletes, moving transactions to a replacement found by name', async () => {
    mock.deletePayee.mockResolvedValue({ id: PAYEE_2, deleted: true });
    await run('delete', PAYEE_2, '--replacement', 'Corner Cafe', '--yes');
    expect(mock.deletePayee).toHaveBeenCalledWith(PAYEE_2, PAYEE, undefined);
    expect(out).toHaveBeenCalledWith({ id: PAYEE_2, deleted: true });
  });

  it('previews without --yes on --dry-run', async () => {
    await run('delete', PAYEE_2, '--replacement', PAYEE, '--dry-run');
    expect(mock.deletePayee).not.toHaveBeenCalled();
    const result = JSON.parse(JSON.stringify(out.mock.calls[0][0]));
    expect(result.requests).toEqual([
      { method: 'DELETE', path: `/plans/${BUDGET}/payees/${PAYEE_2}?replacement_payee_id=${PAYEE}` },
    ]);
  });

  it('refuses a payee as its own replacement', async () => {
    await expectCliError(() => run('delete', PAYEE, '--replacement', PAYEE, '--yes'), 400);
  });
});

describe('ynab payees locations', () => {
  it('lists all locations, or one payee\'s', async () => {
    mock.getPayeeLocations.mockResolvedValue([{ id: 'l1', payee_id: PAYEE }]);
    mock.getPayeeLocationsByPayee.mockResolvedValue([{ id: 'l2', payee_id: PAYEE_2 }]);
    await run('locations');
    expect(out).toHaveBeenLastCalledWith([{ id: 'l1', payee_id: PAYEE }]);
    await run('locations', PAYEE_2);
    expect(mock.getPayeeLocationsByPayee).toHaveBeenCalledWith(PAYEE_2, undefined);
  });
});

describe('ynab payees transactions', () => {
  it('lists the payee\'s transactions with the shared filters', async () => {
    mock.getTransactionsByPayee.mockResolvedValue({
      transactions: [
        { id: 't1', date: '2026-01-05', amount: -5000, approved: true, cleared: 'cleared', account_id: 'a' },
        { id: 't2', date: '2026-01-06', amount: -9000, approved: false, cleared: 'uncleared', account_id: 'a' },
      ],
      server_knowledge: 3,
    });
    await run('transactions', PAYEE, '--since', '2026-01-01', '--approved', 'false', '--fields', 'id,amount');
    expect(mock.getTransactionsByPayee).toHaveBeenCalledWith(
      PAYEE,
      expect.objectContaining({ sinceDate: '2026-01-01' })
    );
    expect(out).toHaveBeenCalledWith([{ id: 't2', amount: -9000 }]);
  });
});

describe('MCP payee tools', () => {
  it('share the CLI operations', async () => {
    mock.getPayee.mockResolvedValue(payees[0]);
    expect(await tool('get_payee').run({ payee: 'Corner Cafe', fields: 'id' })).toEqual({ id: PAYEE });
  });

  it('delete without a yes parameter (the host approves the call)', async () => {
    mock.deletePayee.mockResolvedValue({ id: PAYEE, deleted: true });
    expect(tool('delete_payee').params.yes).toBeUndefined();
    await tool('delete_payee').run({ payee: PAYEE });
    expect(mock.deletePayee).toHaveBeenCalledWith(PAYEE, undefined, undefined);
  });
});
