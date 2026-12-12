import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./lib/output.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./lib/output.js')>()),
  outputJson: vi.fn(),
  outputError: vi.fn(),
  setOutputOptions: vi.fn(),
}));

import { outputError, outputJson, setOutputOptions } from './lib/output.js';
import { createProgram } from './program.js';
import { withFakeApi } from './test-support/fake-api.js';
import { ACCOUNT, BUDGET, TRANSACTION } from './test-support/ids.js';

/**
 * The whole command line, parsed by the real program: what a value that looks like an
 * option turns into, and what "help" prints and exits with.
 */

class Exit extends Error {
  constructor(public readonly code: number) {
    super(`exit ${code}`);
  }
}

const printed = () => JSON.parse(JSON.stringify(vi.mocked(outputJson).mock.calls.at(-1)?.[0]));
const errors = () => vi.mocked(outputError).mock.calls.map(([body]) => body);

/** Run a command line; resolves with the exit code if the program exits. */
async function run(...args: string[]): Promise<number | undefined> {
  try {
    await withFakeApi({}, () => createProgram().parseAsync(['node', 'ynab', ...args]));
    return undefined;
  } catch (error) {
    if (error instanceof Exit) return error.code;
    throw error;
  }
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(process, 'exit').mockImplementation((code) => {
    throw new Exit(Number(code ?? 0));
  });
  // Commander prints help and the version here
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a value that starts like a root option', () => {
  it('keeps a memo that starts with -c whole', async () => {
    await run('transactions', 'update', TRANSACTION, '--memo', '-check 1042', '--budget', BUDGET, '--dry-run');
    expect(errors()).toEqual([]);
    expect(printed().requests[0].body).toEqual({ transaction: { memo: '-check 1042' } });
  });

  it('takes -c as the value of the option before it, and still previews', async () => {
    await run('payees', 'create', '--name', '-c', '--budget', BUDGET, '--dry-run');
    expect(errors()).toEqual([]);
    expect(printed()).toMatchObject({ dry_run: true, requests: [{ method: 'POST', body: { payee: { name: '-c' } } }] });
  });

  it('does not print the version for a value that starts with -V', async () => {
    const code = await run(
      'transactions', 'create', '--account', ACCOUNT, '--amount', '-20', '--payee-name', '-Venmo', '--budget', BUDGET, '--dry-run'
    );
    expect(code).toBeUndefined();
    expect(printed().requests[0].body.transaction).toMatchObject({ amount: -20000, payee_name: '-Venmo' });
  });

  it('prints the version only for --version before a command', async () => {
    expect(await run('--version')).toBe(0);
    expect(await run('payees', 'list', '-V')).toBe(2);
    expect(errors().at(-1)).toMatchObject({ statusCode: 400, detail: "unknown option '-V'" });
  });
});

describe('--compact', () => {
  const create = ['payees', 'create', '--name', 'Corner Cafe', '--budget', BUDGET, '--dry-run'];

  it.each([
    ['before the command', ['--compact', ...create]],
    ['as -c before the command', ['-c', ...create]],
    ['between the group and the command', ['payees', '--compact', ...create.slice(1)]],
    ['as -c between the group and the command', ['payees', '-c', ...create.slice(1)]],
    ['after the command', [...create, '--compact']],
    ['as -c after the command', [...create, '-c']],
  ])('is taken %s', async (_where, args) => {
    await run(...args);
    expect(errors()).toEqual([]);
    expect(setOutputOptions).toHaveBeenLastCalledWith({ compact: true });
  });

  it('is off unless asked for', async () => {
    await run(...create);
    expect(setOutputOptions).toHaveBeenLastCalledWith({ compact: false });
  });
});

describe('help', () => {
  it.each([[['help']], [['help', 'accounts']], [['accounts', 'help', 'list']], [['accounts', 'list', '--help']], [['--help']]])(
    '%j prints help and exits 0 with no error',
    async (args) => {
      expect(await run(...args)).toBe(0);
      expect(errors()).toEqual([]);
    }
  );

  const helpPrinted = () => vi.mocked(process.stdout.write).mock.calls.map(([text]) => String(text)).join('');

  it.each([
    [['help', '--help'], 'Usage: ynab [options] [command]'],
    [['help', '-c'], 'Usage: ynab [options] [command]'],
    [['accounts', 'help', '--compact'], 'Usage: ynab accounts [options] [command]'],
    [['help', '--compact', 'accounts'], 'Usage: ynab accounts [options] [command]'],
    [['accounts', 'help', '-c', 'list'], 'Usage: ynab accounts list [options]'],
  ])('%j reads an option after "help" as an option, not as a command name', async (args, usage) => {
    expect(await run(...args)).toBe(0);
    expect(errors()).toEqual([]);
    expect(helpPrinted()).toContain(usage);
  });

  it('still reports a command that does not exist when an option stands before it', async () => {
    expect(await run('help', '-c', 'nosuch')).toBe(2);
    expect(errors()[0]).toMatchObject({ detail: expect.stringMatching(/^"ynab" has no command "nosuch"\./) });
  });

  it('offers --version only where it is taken: in the root help, not in the help of a command', async () => {
    await run('--help');
    expect(helpPrinted()).toContain('-V, --version');
    vi.mocked(process.stdout.write).mockClear();

    await run('payees', 'list', '--help');
    expect(helpPrinted()).toContain('Global Options:');
    expect(helpPrinted()).toContain('-c, --compact');
    expect(helpPrinted()).not.toContain('--version');
  });

  it('says which subcommands a group has when it is run without one', async () => {
    expect(await run('accounts')).toBe(2);
    expect(errors()).toEqual([
      {
        name: 'cli_error',
        detail: '"ynab accounts" needs a subcommand: list, view, create, transactions, reconcile.',
        statusCode: 400,
        hint: 'Run "ynab accounts --help" for usage and examples.',
      },
    ]);
  });

  it('reports help asked for a command that does not exist', async () => {
    expect(await run('help', 'nosuch')).toBe(2);
    expect(errors()).toHaveLength(1);
    expect(errors()[0]).toMatchObject({ statusCode: 400, detail: expect.stringMatching(/^"ynab" has no command "nosuch"\. Commands: auth, /) });
  });
});
