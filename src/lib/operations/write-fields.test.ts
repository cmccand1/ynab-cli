import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNT, CATEGORY, PAYEE } from '../../test-support/ids.js';

vi.mock('../api-client.js', () => ({
  client: {
    getAccounts: vi.fn(),
    getCategories: vi.fn(),
    getPayees: vi.fn(),
  },
}));

import { client } from '../api-client.js';
import { buildSharedWriteFields, checkSharedWriteInput, toFlagColor, toMilliunits } from './write-fields.js';

const mocked = vi.mocked(client);

beforeEach(() => {
  vi.clearAllMocks();
});

describe('buildSharedWriteFields', () => {
  it('maps flags to API fields, converting the amount and passing IDs through', async () => {
    const fields = await buildSharedWriteFields({
      account: ACCOUNT,
      date: '2026-03-01',
      amount: -21.4,
      payee: PAYEE,
      category: CATEGORY,
      memo: 'Coffee',
      flagColor: 'Blue',
    });
    expect(fields).toEqual({
      account_id: ACCOUNT,
      date: '2026-03-01',
      amount: -21400,
      payee_id: PAYEE,
      category_id: CATEGORY,
      memo: 'Coffee',
      flag_color: 'blue',
    });
    expect(mocked.getAccounts).not.toHaveBeenCalled();
  });

  it('sets only what was passed', async () => {
    expect(await buildSharedWriteFields({ memo: 'x' })).toEqual({ memo: 'x' });
    expect(await buildSharedWriteFields({})).toEqual({});
  });

  it('turns "" into null for memo, category, payee and flag color', async () => {
    expect(await buildSharedWriteFields({ memo: '', category: '', payee: '', flagColor: '' })).toEqual({
      memo: null,
      category_id: null,
      payee_id: null,
      flag_color: null,
    });
  });

  it('resolves names', async () => {
    mocked.getAccounts.mockResolvedValue({
      accounts: [{ id: ACCOUNT, name: 'Checking', closed: false, deleted: false }],
      server_knowledge: 1,
    } as never);
    expect(await buildSharedWriteFields({ account: 'Checking' })).toEqual({ account_id: ACCOUNT });
  });

  it('sends a payee name with a null payee_id, so YNAB matches or creates the payee by name', async () => {
    expect(await buildSharedWriteFields({ payeeName: ' Corner Cafe ' })).toEqual({
      payee_id: null,
      payee_name: 'Corner Cafe',
    });
    expect(mocked.getPayees).not.toHaveBeenCalled();
  });

  it('refuses amounts finer than YNAB stores', async () => {
    await expect(buildSharedWriteFields({ amount: 12.3456 })).rejects.toMatchObject({ statusCode: 400 });
    expect(await buildSharedWriteFields({ amount: 1234567.891 })).toEqual({ amount: 1234567891 });
    expect(await buildSharedWriteFields({ amount: -0.1 - 0.2 })).toEqual({ amount: -300 });
  });

  it('rejects bad input before any lookup', async () => {
    await expect(buildSharedWriteFields({ account: 'Checking', date: '2026-02-30' })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(buildSharedWriteFields({ account: 'Checking', flagColor: 'pink' })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      buildSharedWriteFields({ account: 'Checking', amount: Number.NaN })
    ).rejects.toMatchObject({ statusCode: 400 });
    expect(mocked.getAccounts).not.toHaveBeenCalled();
  });
});

describe('checkSharedWriteInput', () => {
  it('refuses a payee together with a payee name', () => {
    expect(() => checkSharedWriteInput({ payee: PAYEE, payeeName: 'Cafe' })).toThrow(/not both/);
  });

  it('refuses an empty account or payee name', () => {
    expect(() => checkSharedWriteInput({ account: ' ' })).toThrow(/Account cannot be empty/);
    expect(() => checkSharedWriteInput({ payeeName: '' })).toThrow(/Payee name cannot be empty/);
  });
});

describe('toMilliunits and toFlagColor', () => {
  it('converts and validates', () => {
    expect(toMilliunits(12.345)).toBe(12345);
    expect(() => toMilliunits('12' as never)).toThrow(/must be a number/);
    expect(() => toMilliunits(Number.POSITIVE_INFINITY, 'Split amount')).toThrow(/Split amount must be a number/);
    expect(toFlagColor('RED')).toBe('red');
    expect(toFlagColor('')).toBeNull();
    expect(() => toFlagColor('pink')).toThrow(/Invalid flag color/);
  });
});
