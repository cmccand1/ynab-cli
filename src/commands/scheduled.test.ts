import * as ynab from 'ynab';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api-client.js', () => ({
  client: {
    getBudgetId: vi.fn(),
    getScheduledTransactions: vi.fn(),
    getScheduledTransaction: vi.fn(),
    createScheduledTransaction: vi.fn(),
    updateScheduledTransaction: vi.fn(),
    deleteScheduledTransaction: vi.fn(),
    getAccounts: vi.fn(),
    getCategories: vi.fn(),
    getPayees: vi.fn(),
  },
}));

vi.mock('../lib/output.js', () => ({
  outputJson: vi.fn(),
  outputError: vi.fn(),
  toOutput: (data: unknown) => data,
}));

import { client } from '../lib/api-client.js';
import { SCHEDULE_FREQUENCIES } from '../lib/operations/scheduled.js';
import { outputError, outputJson } from '../lib/output.js';
import { scheduledTools } from '../mcp/tools/scheduled.js';
import {
  ACCOUNT,
  ACCOUNT_2,
  BUDGET,
  CATEGORY,
  CATEGORY_2,
  GROUP,
  PAYEE,
  PAYEE_2,
  SCHEDULED,
} from '../test-support/ids.js';
import { createScheduledCommand } from './scheduled.js';

const mock = client as unknown as Record<string, ReturnType<typeof vi.fn>>;
const out = outputJson as ReturnType<typeof vi.fn>;
const err = outputError as ReturnType<typeof vi.fn>;

const run = (...args: string[]) => createScheduledCommand().parseAsync(['node', 'scheduled', ...args]);
const tool = (name: string) => scheduledTools.find((t) => t.name === name)!;
const subcommand = (name: string) => createScheduledCommand().commands.find((c) => c.name() === name)!;

/** What the command printed last, as it would be serialized (dry-run bodies are wrapped). */
const printed = () => JSON.parse(JSON.stringify(out.mock.lastCall![0]));

/** Run a command that must fail, and return the one error it reported. */
async function expectCliError(runIt: () => Promise<unknown>, statusCode: number) {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  err.mockClear();
  await expect(runIt()).rejects.toThrow('process.exit');
  exit.mockRestore();
  expect(err).toHaveBeenCalledTimes(1);
  const error = err.mock.lastCall![0] as { detail: string; hint?: string; statusCode: number };
  expect(error.statusCode).toBe(statusCode);
  return error;
}

/** Commander's own refusals (a missing required flag, a value outside the choices). */
async function expectUsageError(runIt: () => Promise<unknown>): Promise<string> {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  const stderr = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
  await expect(runIt()).rejects.toThrow('process.exit');
  const message = stderr.mock.calls.map((call) => String(call[0])).join('');
  exit.mockRestore();
  stderr.mockRestore();
  return message;
}

// "Today" for every test. A schedule's date must lie between today and five years on.
const TODAY = '2026-06-15';
const NEXT = '2026-07-01';

const schedule = (over: Record<string, unknown> = {}) => ({
  id: SCHEDULED,
  date_first: NEXT,
  date_next: NEXT,
  frequency: 'monthly',
  amount: -18990,
  memo: 'Streaming',
  flag_color: 'blue',
  flag_name: null,
  account_id: ACCOUNT,
  payee_id: PAYEE,
  category_id: CATEGORY,
  transfer_account_id: null,
  deleted: false,
  account_name: 'Checking',
  payee_name: 'YouTube Premium',
  category_name: 'Subscriptions',
  subtransactions: [],
  ...over,
});

interface SaveBody {
  scheduled_transaction: {
    account_id: string;
    date: string;
    amount: number;
    frequency: string;
    payee_id?: string | null;
    payee_name?: string;
    category_id?: string | null;
    memo?: string | null;
    flag_color?: string | null;
  };
}

/** The record YNAB returns when it applies a PUT in full. */
function saved(current: ReturnType<typeof schedule>, body: SaveBody) {
  const sent = body.scheduled_transaction;
  return {
    ...current,
    account_id: sent.account_id,
    date_first: sent.date,
    date_next: sent.date,
    amount: sent.amount,
    frequency: sent.frequency,
    payee_id: sent.payee_id ?? (sent.payee_name ? PAYEE_2 : null),
    payee_name: sent.payee_name ?? (sent.payee_id ? current.payee_name : null),
    category_id: sent.category_id ?? null,
    memo: sent.memo ?? null,
    flag_color: sent.flag_color ?? null,
  };
}

const sentUpdate = () => mock.updateScheduledTransaction.mock.lastCall![1] as SaveBody;

beforeEach(() => {
  // Reset, not clear: a queued one-off answer must never leak into the next test
  vi.resetAllMocks();
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 5, 15, 12));
  mock.getBudgetId.mockResolvedValue(BUDGET);
  mock.getAccounts.mockResolvedValue({
    accounts: [
      { id: ACCOUNT, name: 'Checking', type: 'checking', closed: false, deleted: false },
      { id: ACCOUNT_2, name: 'Savings', type: 'savings', closed: false, deleted: false },
    ],
  });
  mock.getPayees.mockResolvedValue({
    payees: [
      { id: PAYEE, name: 'YouTube Premium', deleted: false },
      { id: PAYEE_2, name: 'Landlord', deleted: false },
    ],
  });
  mock.getCategories.mockResolvedValue({
    category_groups: [
      {
        id: GROUP,
        name: 'Bills',
        deleted: false,
        categories: [
          { id: CATEGORY, name: 'Subscriptions', deleted: false, hidden: false },
          { id: CATEGORY_2, name: 'Rent', deleted: false, hidden: false },
        ],
      },
    ],
  });
  mock.getScheduledTransaction.mockResolvedValue(schedule());
  mock.updateScheduledTransaction.mockImplementation(async (_id: string, body: SaveBody) => saved(schedule(), body));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('ynab scheduled list', () => {
  const rows = [schedule(), schedule({ id: 'gone', deleted: true })];

  beforeEach(() => {
    mock.getScheduledTransactions.mockResolvedValue({ scheduled_transactions: rows, server_knowledge: 12 });
  });

  it('prints a bare array, and drops deleted rows with --active', async () => {
    await run('list');
    expect(mock.getScheduledTransactions).toHaveBeenCalledWith(undefined, undefined);
    expect(out).toHaveBeenLastCalledWith(rows);

    await run('list', '--active', '--fields', 'id,date_next,amount', '--limit', '5', '--budget', BUDGET);
    expect(mock.getScheduledTransactions).toHaveBeenLastCalledWith(BUDGET, undefined);
    expect(out).toHaveBeenLastCalledWith([{ id: SCHEDULED, date_next: NEXT, amount: -18990 }]);
  });

  it('wraps the rows with server_knowledge on a delta request', async () => {
    await run('list', '--last-knowledge', '7');
    expect(mock.getScheduledTransactions).toHaveBeenCalledWith(undefined, 7);
    expect(out).toHaveBeenCalledWith({ scheduled_transactions: rows, server_knowledge: 12 });
  });

  it('refuses --limit with --last-knowledge, and an unknown field, as invalid input', async () => {
    await expectCliError(() => run('list', '--last-knowledge', '7', '--limit', '1'), 400);
    expect(mock.getScheduledTransactions).not.toHaveBeenCalled();

    const error = await expectCliError(() => run('list', '--fields', 'id,amuont'), 400);
    expect(error.detail).toContain('amuont');
    expect(error.detail).toContain('amount');
  });
});

describe('ynab scheduled view', () => {
  it('fetches the scheduled transaction and narrows it with --fields', async () => {
    await run('view', SCHEDULED);
    expect(mock.getScheduledTransaction).toHaveBeenCalledWith(SCHEDULED, undefined);
    expect(out).toHaveBeenLastCalledWith(schedule());

    await run('view', SCHEDULED, '--fields', 'id,frequency', '--budget', BUDGET);
    expect(mock.getScheduledTransaction).toHaveBeenLastCalledWith(SCHEDULED, BUDGET);
    expect(out).toHaveBeenLastCalledWith({ id: SCHEDULED, frequency: 'monthly' });
  });

  it('refuses an empty --fields before any request, and names the fields that exist', async () => {
    await expectCliError(() => run('view', SCHEDULED, '--fields', ''), 400);
    expect(mock.getScheduledTransaction).not.toHaveBeenCalled();

    const error = await expectCliError(() => run('view', SCHEDULED, '--fields', 'next'), 400);
    expect(error.detail).toContain('date_next');
  });
});

describe('ynab scheduled create', () => {
  const basics = ['--account', ACCOUNT, '--date', NEXT, '--amount', '-21.48', '--frequency', 'monthly'];

  beforeEach(() => {
    mock.createScheduledTransaction.mockResolvedValue(schedule({ amount: -21480 }));
  });

  it('sends IDs as given, the amount in milliunits, and prints the scheduled transaction', async () => {
    await run('create', ...basics, '--payee', PAYEE, '--category', CATEGORY, '--memo', 'Renewal', '--flag-color', 'Blue');
    expect(mock.createScheduledTransaction).toHaveBeenCalledWith(
      {
        scheduled_transaction: {
          account_id: ACCOUNT,
          date: NEXT,
          amount: -21480,
          payee_id: PAYEE,
          category_id: CATEGORY,
          memo: 'Renewal',
          flag_color: 'blue',
          frequency: 'monthly',
        },
      },
      undefined
    );
    expect(mock.getAccounts).not.toHaveBeenCalled();
    expect(mock.getPayees).not.toHaveBeenCalled();
    expect(mock.getCategories).not.toHaveBeenCalled();
    expect(out).toHaveBeenCalledWith(schedule({ amount: -21480 }));
  });

  it('resolves the account, payee and category by name', async () => {
    await run('create', '--account', 'savings', '--date', NEXT, '--amount', '-1200', '--frequency', 'monthly', '--payee', 'Landlord', '--category', 'Rent', '-b', BUDGET);
    expect(mock.createScheduledTransaction).toHaveBeenCalledWith(
      {
        scheduled_transaction: {
          account_id: ACCOUNT_2,
          date: NEXT,
          amount: -1200000,
          payee_id: PAYEE_2,
          category_id: CATEGORY_2,
          frequency: 'monthly',
        },
      },
      BUDGET
    );
  });

  it('fails with not-found and a pointer to the list command for an unknown account name', async () => {
    const error = await expectCliError(
      () => run('create', '--account', 'Nowhere', '--date', NEXT, '--amount', '5', '--frequency', 'never'),
      404
    );
    expect(error.hint).toContain('ynab accounts list');
    expect(mock.createScheduledTransaction).not.toHaveBeenCalled();
  });

  it('hands --payee-name to YNAB to match or create, without looking it up', async () => {
    mock.createScheduledTransaction.mockResolvedValue(schedule({ payee_id: PAYEE_2, payee_name: 'Domain Registrar' }));
    await run('create', ...basics, '--payee-name', ' Domain Registrar ');
    expect(mock.getPayees).not.toHaveBeenCalled();
    expect(mock.createScheduledTransaction.mock.lastCall![0].scheduled_transaction).toMatchObject({
      payee_id: null,
      payee_name: 'Domain Registrar',
    });
    expect(out).toHaveBeenCalledWith(expect.objectContaining({ payee_name: 'Domain Registrar' }));
  });

  it('fails loudly, naming the new schedule, when YNAB creates it without the payee that was named', async () => {
    mock.createScheduledTransaction.mockResolvedValue(schedule({ payee_id: null, payee_name: null }));
    const error = await expectCliError(() => run('create', ...basics, '--payee-name', 'Domain Registrar'), 502);
    expect(error.detail).toBe(
      `YNAB created scheduled transaction ${SCHEDULED} but did not apply all of it: the payee is missing instead ` +
        'of "Domain Registrar". Everything else that was passed is saved.'
    );
    expect(error.hint).toContain('Do not create it again');
    expect(error.hint).toContain(`ynab scheduled update ${SCHEDULED}`);
    expect(out).not.toHaveBeenCalled();
  });

  it('checks nothing but a payee given by name: a create has nothing to clear', async () => {
    // YNAB filling in a category of its own is not a failed create
    mock.createScheduledTransaction.mockResolvedValue(schedule({ category_id: CATEGORY_2, memo: 'Added by YNAB' }));
    await run('create', ...basics, '--payee', PAYEE, '--category', '', '--memo', '', '--flag-color', '');
    expect(out).toHaveBeenCalledWith(expect.objectContaining({ category_id: CATEGORY_2 }));
  });

  it('refuses --payee together with --payee-name before any request', async () => {
    await expectCliError(() => run('create', ...basics, '--payee', 'Landlord', '--payee-name', 'Landlord'), 400);
    expect(mock.getPayees).not.toHaveBeenCalled();
    expect(mock.createScheduledTransaction).not.toHaveBeenCalled();
  });

  it('makes --account, --date, --amount and --frequency required options and names them in the usage', async () => {
    const create = subcommand('create');
    const required = create.options.filter((o) => o.mandatory).map((o) => o.long);
    expect(required).toEqual(['--account', '--date', '--amount', '--frequency']);
    expect(create.usage()).toBe(
      '--account <id-or-name> --date <date> --amount <amount> --frequency <frequency> [options]'
    );

    expect(await expectUsageError(() => run('create', '--account', ACCOUNT))).toContain(
      "required option '--date <date>' not specified"
    );
    expect(mock.createScheduledTransaction).not.toHaveBeenCalled();
  });

  it('offers exactly the frequencies of the SDK as choices', async () => {
    expect(SCHEDULE_FREQUENCIES).toEqual(Object.values(ynab.ScheduledTransactionFrequency));
    expect(SCHEDULE_FREQUENCIES).toContain('everyOtherWeek');
    const frequency = subcommand('create').options.find((o) => o.long === '--frequency')!;
    expect(frequency.argChoices).toEqual([...SCHEDULE_FREQUENCIES]);

    const message = await expectUsageError(() => run('create', ...basics.slice(0, 6), '--frequency', 'fortnightly'));
    expect(message).toContain('Allowed choices are never, daily, weekly');
  });

  it.each([
    ['a date that is not YYYY-MM-DD', '07/01/2026'],
    ['a date in the past', '2026-06-14'],
    ['a date more than five years ahead', '2031-06-16'],
  ])('refuses %s before any request', async (_what, date) => {
    const error = await expectCliError(
      () => run('create', '--account', 'Checking', '--date', date, '--amount', '-5', '--frequency', 'monthly'),
      400
    );
    expect(error.detail).toContain(date);
    expect(mock.getAccounts).not.toHaveBeenCalled();
    expect(mock.createScheduledTransaction).not.toHaveBeenCalled();
  });

  it('accepts the last date YNAB takes, and leaves today for YNAB to judge', async () => {
    await run('create', '--account', ACCOUNT, '--date', '2031-06-15', '--amount', '-5', '--frequency', 'yearly');
    await run('create', '--account', ACCOUNT, '--date', TODAY, '--amount', '-5', '--frequency', 'never');
    expect(mock.createScheduledTransaction).toHaveBeenCalledTimes(2);
  });

  it('refuses an amount finer than YNAB stores, and an unknown flag color', async () => {
    await expectCliError(() => run('create', ...basics.slice(0, 4), '--amount', '-21.4812', '--frequency', 'monthly'), 400);
    expect(await expectUsageError(() => run('create', ...basics, '--flag-color', 'pink'))).toContain('Must be one of');
    expect(mock.createScheduledTransaction).not.toHaveBeenCalled();
  });

  it('still accepts the old --payee-id and --category-id spellings, hidden from help', async () => {
    await run('create', ...basics, '--payee-id', PAYEE, '--category-id', CATEGORY);
    expect(mock.createScheduledTransaction.mock.lastCall![0].scheduled_transaction).toMatchObject({
      payee_id: PAYEE,
      category_id: CATEGORY,
    });
    const hidden = subcommand('create')
      .options.filter((o) => o.hidden)
      .map((o) => o.long);
    expect(hidden).toEqual(['--payee-id', '--category-id']);
  });

  it('writes nothing on --dry-run and shows the request', async () => {
    await run('create', ...basics, '--payee-name', 'Domain Registrar', '--dry-run');
    expect(mock.createScheduledTransaction).not.toHaveBeenCalled();
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'POST',
          path: `/plans/${BUDGET}/scheduled_transactions`,
          body: {
            scheduled_transaction: {
              account_id: ACCOUNT,
              date: NEXT,
              amount: -21480,
              payee_id: null,
              payee_name: 'Domain Registrar',
              frequency: 'monthly',
            },
          },
        },
      ],
    });
  });
});

describe('ynab scheduled update', () => {
  it('needs at least one change, and says so before any request', async () => {
    const error = await expectCliError(() => run('update', SCHEDULED), 400);
    expect(error.detail).toBe('Nothing to update.');
    expect(error.hint).toContain('ynab scheduled update <id> --amount');
    expect(mock.getScheduledTransaction).not.toHaveBeenCalled();
    expect(mock.updateScheduledTransaction).not.toHaveBeenCalled();
  });

  it('refuses to update a split schedule, whose lines the API cannot write', async () => {
    mock.getScheduledTransaction.mockResolvedValue(
      schedule({ subtransactions: [{ id: 'l1', amount: -10000, deleted: false }, { id: 'l2', amount: -8990, deleted: false }] })
    );
    const error = await expectCliError(() => run('update', SCHEDULED, '--memo', 'x'), 409);
    expect(error.hint).toContain('YNAB app');
    expect(mock.updateScheduledTransaction).not.toHaveBeenCalled();
  });

  it('keeps every field that was not passed, because the PUT replaces the whole record', async () => {
    await run('update', SCHEDULED, '--amount', '-29');
    expect(mock.updateScheduledTransaction).toHaveBeenCalledWith(
      SCHEDULED,
      {
        scheduled_transaction: {
          account_id: ACCOUNT,
          date: NEXT,
          amount: -29000,
          payee_id: PAYEE,
          category_id: CATEGORY,
          memo: 'Streaming',
          flag_color: 'blue',
          frequency: 'monthly',
        },
      },
      undefined
    );
    expect(out).toHaveBeenCalledWith(schedule({ amount: -29000 }));
  });

  it('changes the account, date, frequency, payee and category, resolving names', async () => {
    await run('update', SCHEDULED, '--account', 'Savings', '--date', '2026-08-01', '--frequency', 'everyOtherMonth', '--payee', 'landlord', '--category', 'Rent', '--memo', 'Flat', '--flag-color', 'red');
    expect(sentUpdate().scheduled_transaction).toEqual({
      account_id: ACCOUNT_2,
      date: '2026-08-01',
      amount: -18990,
      payee_id: PAYEE_2,
      category_id: CATEGORY_2,
      memo: 'Flat',
      flag_color: 'red',
      frequency: 'everyOtherMonth',
    });
  });

  it('hands --payee-name to YNAB with a null payee ID, so YNAB does not keep the old payee', async () => {
    await run('update', SCHEDULED, '--payee-name', 'Corner Cafe');
    expect(mock.getPayees).not.toHaveBeenCalled();
    expect(sentUpdate().scheduled_transaction).toMatchObject({ payee_id: null, payee_name: 'Corner Cafe' });
    expect(out).toHaveBeenCalledWith(expect.objectContaining({ payee_name: 'Corner Cafe' }));
  });

  it('clears the payee, category, memo and flag color with ""', async () => {
    await run('update', SCHEDULED, '--payee', '', '--category', '', '--memo', '', '--flag-color', '');
    expect(sentUpdate().scheduled_transaction).toEqual({
      account_id: ACCOUNT,
      date: NEXT,
      amount: -18990,
      payee_id: null,
      category_id: null,
      memo: null,
      flag_color: null,
      frequency: 'monthly',
    });
    expect(mock.getPayees).not.toHaveBeenCalled();
    expect(mock.getCategories).not.toHaveBeenCalled();
  });

  it('accepts the old --payee-id and --category-id spellings', async () => {
    await run('update', SCHEDULED, '--payee-id', PAYEE_2, '--category-id', CATEGORY_2);
    expect(sentUpdate().scheduled_transaction).toMatchObject({ payee_id: PAYEE_2, category_id: CATEGORY_2 });
  });

  it('refuses invalid input before any request', async () => {
    await expectCliError(() => run('update', SCHEDULED, '--date', '2026-06-01'), 400);
    await expectCliError(() => run('update', SCHEDULED, '--date', 'tomorrow'), 400);
    await expectCliError(() => run('update', SCHEDULED, '--payee', PAYEE, '--payee-name', 'Cafe'), 400);
    await expectCliError(() => run('update', SCHEDULED, '--payee-name', '  '), 400);
    await expectCliError(() => run('update', SCHEDULED, '--account', ''), 400);
    expect(mock.getScheduledTransaction).not.toHaveBeenCalled();
    expect(mock.updateScheduledTransaction).not.toHaveBeenCalled();
  });

  it('fails with not-found for a scheduled transaction that is deleted', async () => {
    mock.getScheduledTransaction.mockResolvedValue(schedule({ deleted: true }));
    await expectCliError(() => run('update', SCHEDULED, '--amount', '-29'), 404);
    expect(mock.updateScheduledTransaction).not.toHaveBeenCalled();
  });

  it('writes nothing on --dry-run and shows the merged body that would be sent', async () => {
    await run('update', SCHEDULED, '--amount', '-29', '--memo', '', '--dry-run');
    expect(mock.updateScheduledTransaction).not.toHaveBeenCalled();
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'PUT',
          path: `/plans/${BUDGET}/scheduled_transactions/${SCHEDULED}`,
          body: {
            scheduled_transaction: {
              account_id: ACCOUNT,
              date: NEXT,
              amount: -29000,
              payee_id: PAYEE,
              category_id: CATEGORY,
              memo: null,
              flag_color: 'blue',
              frequency: 'monthly',
            },
          },
        },
      ],
    });
  });

  it('fails loudly when YNAB answers OK but keeps the old payee or does not clear a value', async () => {
    // YNAB ignoring the change: it returns the record as it was
    mock.updateScheduledTransaction.mockResolvedValue(schedule());

    const named = await expectCliError(() => run('update', SCHEDULED, '--payee-name', 'Corner Cafe'), 502);
    expect(named.detail).toContain('the payee is "YouTube Premium" instead of "Corner Cafe"');
    expect(named.hint).toContain(`ynab scheduled view ${SCHEDULED}`);

    const cleared = await expectCliError(
      () => run('update', SCHEDULED, '--payee', '', '--category', '', '--memo', '', '--flag-color', ''),
      502
    );
    for (const what of ['payee', 'category', 'memo', 'flag color']) {
      expect(cleared.detail).toContain(`the ${what} was not cleared`);
    }
  });

  it('does not second-guess a payee YNAB matched ignoring case', async () => {
    mock.updateScheduledTransaction.mockResolvedValue(schedule({ payee_id: PAYEE_2, payee_name: 'Corner Cafe' }));
    await run('update', SCHEDULED, '--payee-name', 'corner cafe');
    expect(out).toHaveBeenCalledWith(expect.objectContaining({ payee_name: 'Corner Cafe' }));
  });
});

describe('ynab scheduled delete', () => {
  const old = schedule({ date_first: '2025-05-15', date_next: '2026-07-15' });

  beforeEach(() => {
    mock.deleteScheduledTransaction.mockResolvedValue(schedule({ deleted: true }));
  });

  it('needs --yes, says so, and sends nothing', async () => {
    const error = await expectCliError(() => run('delete', SCHEDULED), 400);
    expect(error.hint).toContain('--yes');
    expect(mock.getScheduledTransaction).not.toHaveBeenCalled();
    expect(mock.deleteScheduledTransaction).not.toHaveBeenCalled();
  });

  it('deletes, checks that it is gone, and prints the deleted scheduled transaction', async () => {
    mock.getScheduledTransaction
      .mockResolvedValueOnce(schedule())
      .mockResolvedValueOnce(schedule({ deleted: true }));
    await run('delete', SCHEDULED, '--yes', '-b', BUDGET);
    expect(mock.updateScheduledTransaction).not.toHaveBeenCalled();
    expect(mock.deleteScheduledTransaction).toHaveBeenCalledWith(SCHEDULED, BUDGET);
    expect(mock.getScheduledTransaction).toHaveBeenCalledTimes(2);
    expect(out).toHaveBeenCalledWith(schedule({ deleted: true }));
  });

  it('resets an old first date before deleting, so YNAB does not keep the schedule', async () => {
    mock.getScheduledTransaction.mockResolvedValueOnce(old).mockResolvedValueOnce({ ...old, deleted: true });
    await run('delete', SCHEDULED, '--yes');
    expect(mock.updateScheduledTransaction).toHaveBeenCalledWith(
      SCHEDULED,
      {
        scheduled_transaction: {
          account_id: ACCOUNT,
          date: '2026-07-15',
          amount: -18990,
          payee_id: PAYEE,
          category_id: CATEGORY,
          memo: 'Streaming',
          flag_color: 'blue',
          frequency: 'monthly',
        },
      },
      undefined
    );
    expect(mock.updateScheduledTransaction.mock.invocationCallOrder[0]).toBeLessThan(
      mock.deleteScheduledTransaction.mock.invocationCallOrder[0]
    );
  });

  it('counts a not-found answer to the follow-up read as deleted', async () => {
    mock.getScheduledTransaction
      .mockResolvedValueOnce(schedule())
      .mockRejectedValueOnce({ error: { id: '404.2', name: 'resource_not_found', detail: 'Not found' } });
    await run('delete', SCHEDULED, '--yes');
    expect(out).toHaveBeenCalledWith(schedule({ deleted: true }));
  });

  it('fails loudly when the schedule is still there afterwards', async () => {
    mock.getScheduledTransaction.mockResolvedValue(old);
    const error = await expectCliError(() => run('delete', SCHEDULED, '--yes'), 502);
    expect(error.detail).toContain(`${SCHEDULED} but it still exists`);
    expect(error.detail).toContain('moved from 2025-05-15 to 2026-07-15');
    expect(error.hint).toContain('again is safe');
    expect(out).not.toHaveBeenCalled();
  });

  it('deletes a split schedule without the reset, which would remove its lines', async () => {
    const split = {
      ...old,
      subtransactions: [
        { id: 'l1', amount: -10000, deleted: false },
        { id: 'l2', amount: -8990, deleted: false },
      ],
    };
    mock.getScheduledTransaction.mockResolvedValue(split);
    const error = await expectCliError(() => run('delete', SCHEDULED, '--yes'), 502);
    expect(mock.updateScheduledTransaction).not.toHaveBeenCalled();
    expect(mock.deleteScheduledTransaction).toHaveBeenCalledTimes(1);
    expect(error.hint).toContain('split schedule');

    mock.getScheduledTransaction.mockResolvedValueOnce(split).mockResolvedValueOnce({ ...split, deleted: true });
    await run('delete', SCHEDULED, '--yes');
    expect(mock.updateScheduledTransaction).not.toHaveBeenCalled();
  });

  it('says what was already changed when the delete fails after the date reset', async () => {
    mock.getScheduledTransaction.mockResolvedValue(old);
    mock.deleteScheduledTransaction.mockRejectedValue({
      error: { id: '429', name: 'too_many_requests', detail: 'Too many requests' },
    });
    const error = await expectCliError(() => run('delete', SCHEDULED, '--yes'), 429);
    expect(error.detail).toContain(`${SCHEDULED} was not deleted: Too many requests.`);
    expect(error.detail).toContain('moved from 2025-05-15 to 2026-07-15');
    expect(error.hint).toContain('Deleting it again is safe');
  });

  it('says the delete was never sent when YNAB refuses the date reset that has to come first', async () => {
    mock.getScheduledTransaction.mockResolvedValue(old);
    mock.updateScheduledTransaction.mockRejectedValue({
      error: { id: '400', name: 'bad_request', detail: 'date must be in the future.' },
    });
    const error = await expectCliError(() => run('delete', SCHEDULED, '--yes'), 400);
    expect(error.detail).toBe(
      `Scheduled transaction ${SCHEDULED} was not deleted: moving its first date to 2026-07-15, which has to ` +
        'come first, was refused: date must be in the future. Nothing changed.'
    );
    expect(mock.deleteScheduledTransaction).not.toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
  });

  it('does not claim that nothing changed when the date reset fails without a clear no from YNAB', async () => {
    mock.getScheduledTransaction.mockResolvedValue(old);
    mock.updateScheduledTransaction.mockRejectedValue({
      error: { id: '500', name: 'internal_server_error', detail: 'Something went wrong!' },
    });
    const error = await expectCliError(() => run('delete', SCHEDULED, '--yes'), 500);
    expect(error.detail).toBe(
      `Scheduled transaction ${SCHEDULED} was not deleted: moving its first date to 2026-07-15, which has to ` +
        'come first, failed: Something went wrong. The delete was not sent; the first date may already have moved.'
    );
    expect(error.hint).toContain('Deleting it again is safe');
    expect(mock.deleteScheduledTransaction).not.toHaveBeenCalled();
  });

  it('passes a failed delete through untouched when nothing was changed first', async () => {
    mock.deleteScheduledTransaction.mockRejectedValue({
      error: { id: '429', name: 'too_many_requests', detail: 'Too many requests' },
    });
    const error = await expectCliError(() => run('delete', SCHEDULED, '--yes'), 429);
    expect(error.detail).toBe('Too many requests');
  });

  it('fails with not-found for a scheduled transaction that is already deleted', async () => {
    mock.getScheduledTransaction.mockResolvedValue(schedule({ deleted: true }));
    await expectCliError(() => run('delete', SCHEDULED, '--yes'), 404);
    expect(mock.deleteScheduledTransaction).not.toHaveBeenCalled();
  });

  it('previews every request of the sequence on --dry-run, without --yes', async () => {
    mock.getScheduledTransaction.mockResolvedValue(old);
    await run('delete', SCHEDULED, '--dry-run');
    expect(mock.updateScheduledTransaction).not.toHaveBeenCalled();
    expect(mock.deleteScheduledTransaction).not.toHaveBeenCalled();
    const path = `/plans/${BUDGET}/scheduled_transactions/${SCHEDULED}`;
    expect(printed()).toEqual({
      dry_run: true,
      requests: [
        {
          method: 'PUT',
          path,
          body: {
            scheduled_transaction: {
              account_id: ACCOUNT,
              date: '2026-07-15',
              amount: -18990,
              payee_id: PAYEE,
              category_id: CATEGORY,
              memo: 'Streaming',
              flag_color: 'blue',
              frequency: 'monthly',
            },
          },
        },
        { method: 'DELETE', path },
      ],
      scheduled_transaction: old,
    });
  });

  it('previews a single DELETE when the first date needs no reset', async () => {
    await run('delete', SCHEDULED, '--dry-run');
    expect(printed().requests).toEqual([
      { method: 'DELETE', path: `/plans/${BUDGET}/scheduled_transactions/${SCHEDULED}` },
    ]);
  });
});

describe('MCP scheduled tools', () => {
  it('cover the five commands under the names of the conventions', () => {
    expect(scheduledTools.map((t) => [t.name, t.cli])).toEqual([
      ['list_scheduled_transactions', 'scheduled list'],
      ['get_scheduled_transaction', 'scheduled view'],
      ['create_scheduled_transaction', 'scheduled create'],
      ['update_scheduled_transaction', 'scheduled update'],
      ['delete_scheduled_transaction', 'scheduled delete'],
    ]);
  });

  it('share the CLI operations', async () => {
    mock.getScheduledTransactions.mockResolvedValue({ scheduled_transactions: [schedule()], server_knowledge: 3 });
    expect(await tool('list_scheduled_transactions').run({ fields: 'id', limit: 1 })).toEqual([{ id: SCHEDULED }]);
    expect(await tool('get_scheduled_transaction').run({ id: SCHEDULED, fields: 'id,amount' })).toEqual({
      id: SCHEDULED,
      amount: -18990,
    });

    mock.createScheduledTransaction.mockResolvedValue(schedule());
    await tool('create_scheduled_transaction').run({
      account: 'Checking',
      date: NEXT,
      amount: -18.99,
      frequency: 'monthly',
      payeeName: 'YouTube Premium',
    });
    expect(mock.createScheduledTransaction).toHaveBeenCalledWith(
      {
        scheduled_transaction: {
          account_id: ACCOUNT,
          date: NEXT,
          amount: -18990,
          payee_id: null,
          payee_name: 'YouTube Premium',
          frequency: 'monthly',
        },
      },
      undefined
    );

    await tool('update_scheduled_transaction').run({ id: SCHEDULED, category: '', flagColor: '' });
    expect(sentUpdate().scheduled_transaction).toMatchObject({ category_id: null, flag_color: null, memo: 'Streaming' });
  });

  it('answer a dry run exactly as the command does', async () => {
    await run('update', SCHEDULED, '--amount', '-29', '--dry-run');
    const fromCli = printed();
    const fromTool = await tool('update_scheduled_transaction').run({ id: SCHEDULED, amount: -29, dryRun: true });
    expect(JSON.parse(JSON.stringify(fromTool))).toEqual(fromCli);
  });

  it('validate what Commander would have caught', async () => {
    const create = tool('create_scheduled_transaction');
    await expect(create.run({ account: ACCOUNT, amount: -5 })).rejects.toMatchObject({
      statusCode: 400,
      message: 'Missing required input: date, frequency.',
    });
    await expect(
      create.run({ account: ACCOUNT, date: NEXT, amount: -5, frequency: 'fortnightly' })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(
      tool('update_scheduled_transaction').run({ id: SCHEDULED, frequency: 'Monthly' })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(tool('update_scheduled_transaction').run({ id: SCHEDULED })).rejects.toMatchObject({
      statusCode: 400,
      message: 'Nothing to update.',
    });
    expect(mock.getScheduledTransaction).not.toHaveBeenCalled();
    expect(mock.createScheduledTransaction).not.toHaveBeenCalled();
  });

  it('require the four basics on create only, and take frequency as an enum', () => {
    const required = (name: string) =>
      Object.entries(tool(name).params)
        .filter(([, schema]) => !schema.isOptional())
        .map(([key]) => key);
    expect(required('create_scheduled_transaction')).toEqual(['account', 'date', 'amount', 'frequency']);
    expect(required('update_scheduled_transaction')).toEqual(['id']);

    const frequency = tool('create_scheduled_transaction').params.frequency;
    expect(frequency.safeParse('twiceAMonth').success).toBe(true);
    expect(frequency.safeParse('fortnightly').success).toBe(false);
    // "" clears the flag color on update; on create there is nothing to clear
    expect(tool('update_scheduled_transaction').params.flagColor.safeParse('').success).toBe(true);
    expect(tool('create_scheduled_transaction').params.flagColor.safeParse('').success).toBe(false);
  });

  it('delete without a yes parameter, with the same date reset and check as the command', async () => {
    const old = schedule({ date_first: '2025-05-15', date_next: '2026-07-15' });
    mock.deleteScheduledTransaction.mockResolvedValue({ ...old, deleted: true });
    expect(tool('delete_scheduled_transaction').params.yes).toBeUndefined();

    mock.getScheduledTransaction.mockResolvedValueOnce(old).mockResolvedValueOnce({ ...old, deleted: true });
    expect(await tool('delete_scheduled_transaction').run({ id: SCHEDULED })).toEqual({ ...old, deleted: true });
    expect(mock.updateScheduledTransaction).toHaveBeenCalledTimes(1);
    expect(mock.deleteScheduledTransaction).toHaveBeenCalledWith(SCHEDULED, undefined);

    mock.getScheduledTransaction.mockResolvedValue(old);
    await expect(tool('delete_scheduled_transaction').run({ id: SCHEDULED })).rejects.toMatchObject({
      statusCode: 502,
    });
  });
});
