import type { CommanderError } from 'commander';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../lib/api-client.js', () => ({
  HTTP_METHODS: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
  client: {
    getBudgetId: vi.fn(),
    getBudgets: vi.fn(),
    getBudget: vi.fn(),
    getBudgetSettings: vi.fn(),
    getUser: vi.fn(),
    verifyToken: vi.fn(),
    checkAuthentication: vi.fn(),
    clearApi: vi.fn(),
    rawApiCall: vi.fn(),
    resolveApiPath: vi.fn(),
  },
}));

vi.mock('../lib/auth.js', () => ({
  auth: { setAccessToken: vi.fn(), logout: vi.fn() },
}));

const configStore: { defaultBudget?: string } = {};
vi.mock('../lib/config.js', () => ({
  config: {
    getDefaultBudget: () => configStore.defaultBudget,
    setDefaultBudget: (id: string) => {
      configStore.defaultBudget = id;
    },
    clearDefaultBudget: () => {
      delete configStore.defaultBudget;
    },
  },
}));

vi.mock('../lib/output.js', () => ({
  outputJson: vi.fn(),
  outputError: vi.fn(),
  toOutput: (data: unknown) => data,
}));

import { client } from '../lib/api-client.js';
import { auth } from '../lib/auth.js';
import { YnabCliError } from '../lib/errors.js';
import { outputError, outputJson } from '../lib/output.js';
import { budgetTools } from '../mcp/tools/budgets.js';
import { systemTools } from '../mcp/tools/system.js';
import { BUDGET } from '../test-support/ids.js';
import { createApiCommand } from './api.js';
import { createAuthCommand } from './auth.js';
import { createBudgetsCommand } from './budgets.js';
import { createUserCommand } from './user.js';

const mock = client as unknown as Record<string, ReturnType<typeof vi.fn>>;
const authMock = auth as unknown as Record<string, ReturnType<typeof vi.fn>>;
const out = outputJson as ReturnType<typeof vi.fn>;
const err = outputError as ReturnType<typeof vi.fn>;

const budgets = (...args: string[]) => createBudgetsCommand().parseAsync(['node', 'budgets', ...args]);
const authCmd = (...args: string[]) => createAuthCommand().parseAsync(['node', 'auth', ...args]);
const api = (...args: string[]) => createApiCommand().parseAsync(['node', 'api', ...args]);

async function expectCliError(runIt: () => Promise<unknown>, statusCode: number) {
  const exit = vi.spyOn(process, 'exit').mockImplementation(() => {
    throw new Error('process.exit');
  });
  await expect(runIt()).rejects.toThrow('process.exit');
  expect(err).toHaveBeenCalledWith(expect.objectContaining({ statusCode }));
  exit.mockRestore();
}

/** What was printed last, as JSON would show it */
const lastPrinted = () => JSON.parse(JSON.stringify(out.mock.calls.at(-1)?.[0]));

const budgetRows = [
  { id: BUDGET, name: 'Household', last_modified_on: '2026-03-01T00:00:00Z' },
  { id: '00000000-0000-4000-8000-00000000b002', name: 'Side Business', last_modified_on: '2026-02-01T00:00:00Z' },
];

const savedBudgetEnv = process.env.YNAB_BUDGET_ID;

beforeEach(() => {
  vi.clearAllMocks();
  delete configStore.defaultBudget;
  delete process.env.YNAB_BUDGET_ID;
  mock.getBudgetId.mockImplementation(async (value?: string) =>
    value === 'Household' || value === undefined ? BUDGET : value
  );
  mock.getBudgets.mockResolvedValue({ budgets: budgetRows, default_budget: null });
  mock.getBudget.mockResolvedValue({ budget: { id: BUDGET, name: 'Household', accounts: [] }, server_knowledge: 12 });
  mock.getBudgetSettings.mockResolvedValue({ date_format: { format: 'YYYY-MM-DD' }, currency_format: { iso_code: 'USD' } });
  mock.resolveApiPath.mockImplementation(async (path: string) => path.replace('{plan_id}', BUDGET));
});

afterEach(() => {
  if (savedBudgetEnv === undefined) delete process.env.YNAB_BUDGET_ID;
  else process.env.YNAB_BUDGET_ID = savedBudgetEnv;
});

describe('ynab budgets', () => {
  it('list prints a bare array, narrowed by --fields and --limit', async () => {
    await budgets('list', '--fields', 'id,name', '--limit', '1');
    expect(mock.getBudgets).toHaveBeenCalledWith(false);
    expect(out).toHaveBeenCalledWith([{ id: BUDGET, name: 'Household' }]);
  });

  it('view takes the budget as an argument, a name or the default', async () => {
    await budgets('view', 'Household', '--fields', 'id,name');
    expect(mock.getBudget).toHaveBeenLastCalledWith('Household', undefined);
    expect(out).toHaveBeenLastCalledWith({ id: BUDGET, name: 'Household' });

    await budgets('view');
    expect(mock.getBudget).toHaveBeenLastCalledWith(undefined, undefined);

    await budgets('view', '--budget', 'Household');
    expect(mock.getBudget).toHaveBeenLastCalledWith('Household', undefined);
  });

  it('view with --last-knowledge returns { budget, server_knowledge }', async () => {
    await budgets('view', '--last-knowledge', '10');
    expect(mock.getBudget).toHaveBeenLastCalledWith(undefined, 10);
    expect(out).toHaveBeenLastCalledWith({
      budget: { id: BUDGET, name: 'Household', accounts: [] },
      server_knowledge: 12,
    });
  });

  it('settings', async () => {
    await budgets('settings', '--fields', 'currency_format');
    expect(out).toHaveBeenCalledWith({ currency_format: { iso_code: 'USD' } });
  });

  it('set-default resolves a name and saves the ID', async () => {
    await budgets('set-default', 'Household');
    expect(configStore.defaultBudget).toBe(BUDGET);
    expect(out).toHaveBeenCalledWith({ default_budget: { id: BUDGET, name: 'Household', source: 'config' } });
  });

  it('set-default refuses a budget the token cannot open', async () => {
    await expectCliError(() => budgets('set-default', '00000000-0000-4000-8000-0000000000ff'), 404);
    expect(configStore.defaultBudget).toBeUndefined();
  });

  it('get-default and clear-default report the source, with no request', async () => {
    await budgets('get-default');
    expect(out).toHaveBeenLastCalledWith({ default_budget: null });

    process.env.YNAB_BUDGET_ID = 'env-budget';
    await budgets('get-default');
    expect(out).toHaveBeenLastCalledWith({ default_budget: { id: 'env-budget', source: 'environment' } });

    configStore.defaultBudget = BUDGET;
    await budgets('get-default');
    expect(out).toHaveBeenLastCalledWith({ default_budget: { id: BUDGET, source: 'config' } });

    await budgets('clear-default');
    expect(configStore.defaultBudget).toBeUndefined();
    expect(out).toHaveBeenLastCalledWith({ default_budget: { id: 'env-budget', source: 'environment' } });
    expect(mock.getBudgets).not.toHaveBeenCalled();
  });

  it('the MCP tools run the same operations', async () => {
    const getBudget = budgetTools.find((t) => t.name === 'get_budget')!;
    expect(await getBudget.run({ budget: 'Household', fields: 'name' })).toEqual({ name: 'Household' });
  });
});

describe('ynab user info', () => {
  it('prints the user', async () => {
    mock.getUser.mockResolvedValue({ id: 'user-1' });
    await createUserCommand().parseAsync(['node', 'user', 'info']);
    expect(out).toHaveBeenCalledWith({ id: 'user-1' });
  });
});

describe('ynab auth', () => {
  it('login checks the token with YNAB before storing it', async () => {
    mock.verifyToken.mockResolvedValue({ id: 'user-1' });
    await authCmd('login', '--token', ' good-token ');
    expect(mock.verifyToken).toHaveBeenCalledWith('good-token');
    expect(authMock.setAccessToken).toHaveBeenCalledWith('good-token');
    expect(mock.verifyToken.mock.invocationCallOrder[0]).toBeLessThan(
      authMock.setAccessToken.mock.invocationCallOrder[0]
    );
    expect(out).toHaveBeenCalledWith({ authenticated: true, credential: 'keychain', user: { id: 'user-1' } });
  });

  it('login with a token YNAB refuses stores nothing', async () => {
    mock.verifyToken.mockRejectedValue({ error: { id: '401', name: 'unauthorized', detail: 'Unauthorized' } });
    await expectCliError(() => authCmd('login', '--token', 'bad-token'), 401);
    expect(authMock.setAccessToken).not.toHaveBeenCalled();
  });

  it('login refuses an empty token before any request', async () => {
    await expectCliError(() => authCmd('login', '--token', '  '), 400);
    expect(mock.verifyToken).not.toHaveBeenCalled();
  });

  it('status always has the same keys', async () => {
    mock.checkAuthentication.mockResolvedValueOnce({
      authenticated: true,
      credentialPresent: true,
      source: 'keychain',
      user: { id: 'user-1', name: 'not printed' },
    });
    await authCmd('status');
    expect(out).toHaveBeenLastCalledWith({ authenticated: true, credential: 'keychain', user: { id: 'user-1' } });

    mock.checkAuthentication.mockResolvedValueOnce({ authenticated: false, credentialPresent: true, source: 'environment' });
    await authCmd('status');
    expect(out).toHaveBeenLastCalledWith({ authenticated: false, credential: 'environment', user: null });

    mock.checkAuthentication.mockResolvedValueOnce({ authenticated: false, credentialPresent: false });
    await authCmd('status');
    expect(out).toHaveBeenLastCalledWith({ authenticated: false, credential: null, user: null });
  });

  it('logout says whether a token was removed', async () => {
    authMock.logout.mockResolvedValue(false);
    await authCmd('logout');
    expect(out).toHaveBeenCalledWith({ logged_out: true, credential_removed: false });
    expect(mock.clearApi).toHaveBeenCalled();
  });

  it('a logout that fails part-way still drops the client built with the old token', async () => {
    authMock.logout.mockRejectedValue(
      new YnabCliError('The stored token was removed, but the default budget is still set. Not writable', 500)
    );
    await expectCliError(() => authCmd('logout'), 500);
    expect(mock.clearApi).toHaveBeenCalled();
    expect(out).not.toHaveBeenCalled();
  });

  it('the check_auth tool runs the same operation', async () => {
    mock.checkAuthentication.mockResolvedValue({ authenticated: false, credentialPresent: false });
    const tool = systemTools.find((t) => t.name === 'check_auth')!;
    expect(await tool.run({})).toEqual({ authenticated: false, credential: null, user: null });
  });
});

describe('ynab api', () => {
  it('prints the answer unconverted, and takes the method in any case', async () => {
    mock.rawApiCall.mockResolvedValue({ data: { transaction: { amount: -21400 } } });
    await api('get', '/plans/{plan_id}/transactions/abc');
    expect(mock.rawApiCall).toHaveBeenCalledWith('GET', '/plans/{plan_id}/transactions/abc', undefined, undefined);
    expect(lastPrinted()).toEqual({ data: { transaction: { amount: -21400 } } });
  });

  it('sends --data as given', async () => {
    mock.rawApiCall.mockResolvedValue({ data: {} });
    await api('POST', '/plans/{plan_id}/payees', '--data', '{"payee": {"name": "Cafe"}}', '--budget', BUDGET);
    expect(mock.rawApiCall).toHaveBeenCalledWith('POST', '/plans/{plan_id}/payees', { payee: { name: 'Cafe' } }, BUDGET);
  });

  it('refuses --data on GET and DELETE, and a missing --data on a write', async () => {
    await expectCliError(() => api('GET', '/user', '--data', '{}'), 400);
    await expectCliError(() => api('DELETE', '/plans/x/transactions/y', '--data', '{}'), 400);
    await expectCliError(() => api('PATCH', '/plans/x/transactions'), 400);
    expect(mock.rawApiCall).not.toHaveBeenCalled();
  });

  it('plans the request on --dry-run and sends nothing', async () => {
    await api('PUT', '/plans/{plan_id}/transactions/t1', '--data', '{"transaction": {"amount": -21400}}', '--dry-run');
    expect(mock.rawApiCall).not.toHaveBeenCalled();
    expect(lastPrinted()).toEqual({
      dry_run: true,
      requests: [{ method: 'PUT', path: `/plans/${BUDGET}/transactions/t1`, body: { transaction: { amount: -21400 } } }],
    });
  });

  it('rejects an unknown method as a usage error', async () => {
    const command = createApiCommand().exitOverride().configureOutput({ writeErr: () => {}, outputError: () => {} });
    const code = await command.parseAsync(['node', 'api', 'FETCH', '/user']).then(
      () => 'no error',
      (error: CommanderError) => error.code
    );
    expect(code).toBe('commander.invalidArgument');
  });

  it('the raw_api_call tool returns the answer untouched', async () => {
    mock.rawApiCall.mockResolvedValue({ data: { amount: -21400 } });
    const tool = systemTools.find((t) => t.name === 'raw_api_call')!;
    expect(tool.raw).toBe(true);
    expect(JSON.parse(JSON.stringify(await tool.run({ method: 'GET', path: '/user' })))).toEqual({
      data: { amount: -21400 },
    });
  });
});
