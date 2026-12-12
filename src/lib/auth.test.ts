import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const mockEntry = {
  getPassword: vi.fn(),
  setPassword: vi.fn(),
  deletePassword: vi.fn(),
};

vi.mock('@napi-rs/keyring', () => ({
  Entry: function () {
    return mockEntry;
  },
}));

// In-memory stand-in so tests never touch the user's real config file
const mockConfigStore: { defaultBudget?: string } = {};

vi.mock('./config.js', () => ({
  config: {
    getDefaultBudget: () => mockConfigStore.defaultBudget,
    setDefaultBudget: (budgetId: string) => {
      mockConfigStore.defaultBudget = budgetId;
    },
    clearDefaultBudget: () => {
      delete mockConfigStore.defaultBudget;
    },
  },
}));

import { AuthManager, resetKeyringForTesting } from './auth.js';
import { config } from './config.js';
import { YnabCliError } from './errors.js';

describe('AuthManager', () => {
  let auth: AuthManager;
  const originalApiKey = process.env.YNAB_API_KEY;
  const testToken = 'test-token-abc123';
  const updatedToken = 'test-token-xyz789';

  beforeEach(() => {
    vi.clearAllMocks();
    resetKeyringForTesting();
    mockEntry.getPassword.mockReturnValue(null);
    mockEntry.deletePassword.mockReturnValue(false);
    delete process.env.YNAB_API_KEY;
    auth = new AuthManager();
  });

  afterEach(() => {
    if (originalApiKey === undefined) {
      delete process.env.YNAB_API_KEY;
    } else {
      process.env.YNAB_API_KEY = originalApiKey;
    }
    config.clearDefaultBudget();
  });

  describe('token management', () => {
    it('should store and retrieve access token', async () => {
      mockEntry.getPassword.mockReturnValue(testToken);

      await auth.setAccessToken(testToken);
      const retrieved = await auth.getAccessToken();

      expect(retrieved).toBe(testToken);
    });

    it('should return null when no token stored', async () => {
      const token = await auth.getAccessToken();
      expect(token).toBe(null);
    });

    it('should update existing token', async () => {
      mockEntry.getPassword.mockReturnValue(updatedToken);

      await auth.setAccessToken(testToken);
      await auth.setAccessToken(updatedToken);

      const retrieved = await auth.getAccessToken();
      expect(retrieved).toBe(updatedToken);
    });

    it('should delete token and return true', async () => {
      mockEntry.deletePassword.mockReturnValue(true);

      const result = await auth.deleteAccessToken();

      expect(result).toBe(true);
    });

    it('should return false when deleting non-existent token', async () => {
      const result = await auth.deleteAccessToken();
      expect(result).toBe(false);
    });

    it('reports a keychain that refuses the token as a 500 with a remedy', async () => {
      mockEntry.setPassword.mockImplementation(() => {
        throw new Error('Secret Service: no result found');
      });

      const failure = auth.setAccessToken(testToken);
      await expect(failure).rejects.toBeInstanceOf(YnabCliError);
      await expect(failure).rejects.toMatchObject({
        statusCode: 500,
        message: 'The token could not be stored in the OS keychain: Secret Service: no result found',
        hint: expect.stringContaining('YNAB_API_KEY'),
      });
    });

    it('reports a keychain that cannot delete as a 500', async () => {
      mockEntry.deletePassword.mockImplementation(() => {
        throw new Error('locked');
      });
      await expect(auth.deleteAccessToken()).rejects.toMatchObject({ statusCode: 500 });
      mockEntry.deletePassword.mockReset();
    });
  });

  describe('credential resolution', () => {
    it('should resolve a keychain token', async () => {
      mockEntry.getPassword.mockReturnValue(testToken);

      const credential = await auth.resolveCredential();

      expect(credential).toEqual({ token: testToken, source: 'keychain' });
    });

    it('should resolve YNAB_API_KEY', async () => {
      process.env.YNAB_API_KEY = testToken;

      const credential = await auth.resolveCredential();

      expect(credential).toEqual({ token: testToken, source: 'environment' });
    });

    it('should prefer a keychain token over YNAB_API_KEY', async () => {
      mockEntry.getPassword.mockReturnValue(testToken);
      process.env.YNAB_API_KEY = updatedToken;

      const credential = await auth.resolveCredential();

      expect(credential).toEqual({ token: testToken, source: 'keychain' });
    });

    it('should return null when no credential is configured', async () => {
      const credential = await auth.resolveCredential();

      expect(credential).toBe(null);
    });

    it('should return null after token deletion', async () => {
      mockEntry.deletePassword.mockReturnValue(true);

      await auth.deleteAccessToken();
      const credential = await auth.resolveCredential();

      expect(credential).toBe(null);
    });
  });

  describe('logout', () => {
    it('forgets the default budget even when the keychain cannot be opened, then reports the failure', async () => {
      config.setDefaultBudget('test-budget-id');
      mockEntry.deletePassword.mockImplementation(() => {
        throw new Error("Couldn't access platform storage: AccessDenied\n\nCaused by:\n    AccessDenied\n\nStack backtrace:\n   0: <unknown>");
      });

      const error = await auth.logout().catch((e: unknown) => e);
      expect(error).toBeInstanceOf(YnabCliError);
      expect((error as YnabCliError).message).toBe(
        "The token could not be removed from the OS keychain: Couldn't access platform storage: AccessDenied"
      );
      expect(config.getDefaultBudget()).toBeUndefined();
    });

    it('reports the keychain failure, not a config failure that follows it', async () => {
      mockEntry.deletePassword.mockImplementation(() => {
        throw new Error("Couldn't access platform storage: AccessDenied");
      });
      const clear = vi.spyOn(config, 'clearDefaultBudget').mockImplementation(() => {
        throw new YnabCliError('The ynab-cli config file could not be read: damaged', 500);
      });
      await expect(auth.logout()).rejects.toThrow('The token could not be removed from the OS keychain');
      expect(clear).toHaveBeenCalledTimes(1);
      clear.mockRestore();
    });

    it('says what became of the token when the default budget could not be cleared', async () => {
      const clear = vi.spyOn(config, 'clearDefaultBudget').mockImplementation(() => {
        throw new YnabCliError('The ynab-cli config file could not be written: EACCES', 500, { hint: 'Make it writable.' });
      });

      mockEntry.deletePassword.mockReturnValue(true);
      const removed = (await auth.logout().catch((e: unknown) => e)) as YnabCliError;
      expect(removed).toBeInstanceOf(YnabCliError);
      expect(removed.message).toBe(
        'The stored token was removed, but the default budget is still set. The ynab-cli config file could not be written: EACCES'
      );
      expect(removed.statusCode).toBe(500);
      expect(removed.hint).toBe('Make it writable.');

      mockEntry.deletePassword.mockReturnValue(false);
      await expect(auth.logout()).rejects.toThrow(
        'There was no stored token to remove, but the default budget is still set. The ynab-cli config file could not be written: EACCES'
      );
      clear.mockRestore();
    });

    it('should remove token and clear default budget', async () => {
      config.setDefaultBudget('test-budget-id');
      mockEntry.deletePassword.mockReturnValue(true);

      expect(await auth.logout()).toBe(true);
      expect(config.getDefaultBudget()).toBeUndefined();
    });
  });
});
