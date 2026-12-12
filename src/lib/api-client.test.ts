import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('ynab', () => ({ API: vi.fn() }));

vi.mock('./auth.js', () => ({
  auth: { resolveCredential: vi.fn() },
}));

import * as ynab from 'ynab';
import { auth } from './auth.js';
import { YnabClient } from './api-client.js';

const mockApiConstructor = ynab.API as unknown as ReturnType<typeof vi.fn>;
const mockGetUser = vi.fn();
const mockResolveCredential = auth.resolveCredential as ReturnType<typeof vi.fn>;

describe('YnabClient authentication status', () => {
  const validToken = 'valid-test-token';

  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-id' } } });
    mockApiConstructor.mockImplementation(function () {
      return { user: { getUser: mockGetUser } };
    });
  });

  it('returns authenticated for a valid keychain token', async () => {
    mockResolveCredential.mockResolvedValue({ token: validToken, source: 'keychain' });

    const status = await new YnabClient().checkAuthentication();

    expect(status).toEqual({
      authenticated: true,
      credentialPresent: true,
      source: 'keychain',
      user: { id: 'user-id' },
    });
    expect(mockApiConstructor).toHaveBeenCalledWith(validToken);
  });

  it('returns authenticated for a valid YNAB_API_KEY', async () => {
    mockResolveCredential.mockResolvedValue({ token: validToken, source: 'environment' });

    const status = await new YnabClient().checkAuthentication();

    expect(status.authenticated).toBe(true);
    expect(mockApiConstructor).toHaveBeenCalledWith(validToken);
  });

  it('returns unauthenticated for an invalid YNAB_API_KEY', async () => {
    mockResolveCredential.mockResolvedValue({ token: 'invalid-test-token', source: 'environment' });
    mockGetUser.mockRejectedValue({
      error: { id: '401', name: 'unauthorized', detail: 'Unauthorized' },
    });

    const status = await new YnabClient().checkAuthentication();

    expect(status).toEqual({ authenticated: false, credentialPresent: true, source: 'environment' });
  });

  it('propagates network failures', async () => {
    mockResolveCredential.mockResolvedValue({ token: validToken, source: 'keychain' });
    mockGetUser.mockRejectedValue(new TypeError('fetch failed'));

    await expect(new YnabClient().checkAuthentication()).rejects.toThrow('fetch failed');
  });

  it('propagates rate limit failures', async () => {
    mockResolveCredential.mockResolvedValue({ token: validToken, source: 'keychain' });
    const rateLimitError = {
      error: { id: '429', name: 'too_many_requests', detail: 'Too many requests' },
    };
    mockGetUser.mockRejectedValue(rateLimitError);

    await expect(new YnabClient().checkAuthentication()).rejects.toEqual(rateLimitError);
  });

  it('uses the validated API instance after credential rotation', async () => {
    const client = new YnabClient();
    mockResolveCredential.mockResolvedValue({ token: 'first-token', source: 'keychain' });

    await client.checkAuthentication();

    mockResolveCredential.mockResolvedValue({ token: 'second-token', source: 'keychain' });
    await client.checkAuthentication();
    await client.getUser();

    expect(mockApiConstructor).toHaveBeenCalledTimes(2);
    expect(mockApiConstructor).toHaveBeenLastCalledWith('second-token');
  });

  it('returns unauthenticated without making a request when no credential exists', async () => {
    mockResolveCredential.mockResolvedValue(null);

    const status = await new YnabClient().checkAuthentication();

    expect(status).toEqual({ authenticated: false, credentialPresent: false });
    expect(mockApiConstructor).not.toHaveBeenCalled();
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it('clears the cached API when no credential exists', async () => {
    const client = new YnabClient();
    mockResolveCredential.mockResolvedValue({ token: validToken, source: 'keychain' });

    await client.checkAuthentication();

    mockResolveCredential.mockResolvedValue(null);
    await expect(client.getApi()).rejects.toMatchObject({ statusCode: 401 });

    mockResolveCredential.mockResolvedValue({ token: validToken, source: 'keychain' });
    await client.getUser();

    expect(mockApiConstructor).toHaveBeenCalledTimes(2);
  });
});

describe('YnabClient transaction list arguments', () => {
  // ynab SDK 5 inserted untilDate after sinceDate; a missing placeholder shifts type into untilDate.
  const data = { data: { transactions: [], server_knowledge: 1 } };
  const transactions = {
    getTransactions: vi.fn().mockResolvedValue(data),
    getTransactionsByAccount: vi.fn().mockResolvedValue(data),
    getTransactionsByCategory: vi.fn().mockResolvedValue(data),
    getTransactionsByPayee: vi.fn().mockResolvedValue(data),
    getTransactionsByMonth: vi.fn().mockResolvedValue(data),
  };
  const plan = '00000000-0000-4000-8000-00000000b001';
  const params = { budgetId: plan, sinceDate: '2026-01-01', type: 'unapproved', lastKnowledgeOfServer: 7 };

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveCredential.mockResolvedValue({ token: 'token', source: 'keychain' });
    mockApiConstructor.mockImplementation(function () {
      return { transactions };
    });
  });

  it('passes type and server knowledge in the SDK 5 positions', async () => {
    const client = new YnabClient();
    await client.getTransactions(params);
    await client.getTransactionsByAccount('acct', params);
    await client.getTransactionsByCategory('cat', params);
    await client.getTransactionsByPayee('payee', params);

    expect(transactions.getTransactions).toHaveBeenCalledWith(plan, '2026-01-01', undefined, 'unapproved', 7);
    expect(transactions.getTransactionsByAccount).toHaveBeenCalledWith(plan, 'acct', '2026-01-01', undefined, 'unapproved', 7);
    expect(transactions.getTransactionsByCategory).toHaveBeenCalledWith(plan, 'cat', '2026-01-01', undefined, 'unapproved', 7);
    expect(transactions.getTransactionsByPayee).toHaveBeenCalledWith(plan, 'payee', '2026-01-01', undefined, 'unapproved', 7);
  });

  it('passes untilDate to the API in its own position', async () => {
    const client = new YnabClient();
    const withUntil = { ...params, untilDate: '2026-01-31' };
    await client.getTransactions(withUntil);
    await client.getTransactionsByMonth('2026-01-01', withUntil);

    expect(transactions.getTransactions).toHaveBeenCalledWith(plan, '2026-01-01', '2026-01-31', 'unapproved', 7);
    expect(transactions.getTransactionsByMonth).toHaveBeenCalledWith(plan, '2026-01-01', '2026-01-01', '2026-01-31', 'unapproved', 7);
  });
});

describe('YnabClient budget selection', () => {
  const plan = '00000000-0000-4000-8000-00000000b001';
  const getPlans = vi.fn();

  beforeEach(() => {
    vi.clearAllMocks();
    mockResolveCredential.mockResolvedValue({ token: 'token', source: 'keychain' });
    getPlans.mockResolvedValue({ data: { plans: [{ id: plan, name: 'Household' }, { id: 'other', name: 'Business' }] } });
    mockApiConstructor.mockImplementation(function () {
      return { plans: { getPlans } };
    });
  });

  it('uses an ID or last-used as given, without a request', async () => {
    const client = new YnabClient();
    expect(await client.getBudgetId(plan)).toBe(plan);
    expect(await client.getBudgetId('last-used')).toBe('last-used');
    expect(getPlans).not.toHaveBeenCalled();
  });

  it('looks a budget name up once, ignoring case', async () => {
    const client = new YnabClient();
    expect(await client.getBudgetId('household')).toBe(plan);
    expect(await client.getBudgetId('household')).toBe(plan);
    expect(getPlans).toHaveBeenCalledTimes(1);
  });

  it('finds a budget whose name YNAB stores with outer spaces, as it does every other name', async () => {
    getPlans.mockResolvedValue({ data: { plans: [{ id: plan, name: ' Household ' }, { id: 'other', name: 'Business' }] } });
    expect(await new YnabClient().getBudgetId('Household')).toBe(plan);
    expect(await new YnabClient().getBudgetId(' household')).toBe(plan);
  });

  it('reads the budget list once for lookups made at the same time', async () => {
    const client = new YnabClient();
    const ids = await Promise.all([client.getBudgetId('Household'), client.getBudgetId('Household'), client.getBudgetId('Household')]);
    expect(ids).toEqual([plan, plan, plan]);
    expect(getPlans).toHaveBeenCalledTimes(1);
  });

  it('does not remember a lookup that failed', async () => {
    const client = new YnabClient();
    getPlans.mockRejectedValueOnce({ error: { id: '429', name: 'too_many_requests', detail: 'Too many requests' } });
    await expect(client.getBudgetId('Household')).rejects.toMatchObject({ error: { id: '429' } });
    expect(await client.getBudgetId('Household')).toBe(plan);
    expect(getPlans).toHaveBeenCalledTimes(2);
  });

  it('fails with not-found and a pointer to the list for an unknown name', async () => {
    await expect(new YnabClient().getBudgetId('Nope')).rejects.toMatchObject({
      statusCode: 404,
      hint: expect.stringContaining('ynab budgets list'),
    });
  });
});
