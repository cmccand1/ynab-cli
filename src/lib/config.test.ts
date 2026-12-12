import { beforeEach, describe, expect, it, vi } from 'vitest';

// What opening the config store does: return a store, or throw as the conf package would
const open = vi.fn();

vi.mock('conf', () => ({
  default: function () {
    return open();
  },
}));

const fsError = (code: string, message: string) => Object.assign(new Error(message), { code });

async function freshConfig() {
  vi.resetModules();
  return (await import('./config.js')).config;
}

describe('the config store', () => {
  beforeEach(() => {
    open.mockReset();
  });

  it('reads and writes the default budget', async () => {
    const values = new Map<string, string>();
    open.mockReturnValue({
      get: (key: string) => values.get(key),
      set: (key: string, value: string) => values.set(key, value),
      delete: (key: string) => values.delete(key),
    });
    const config = await freshConfig();
    expect(config.getDefaultBudget()).toBeUndefined();
    config.setDefaultBudget('b1');
    expect(config.getDefaultBudget()).toBe('b1');
    config.clearDefaultBudget();
    expect(config.getDefaultBudget()).toBeUndefined();
    expect(open).toHaveBeenCalledTimes(1);
  });

  it.each(['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR'])(
    'has no stored default where the config file cannot be created (%s), so YNAB_BUDGET_ID is used',
    async (code) => {
      open.mockImplementation(() => {
        throw fsError(code, `${code}: operation not permitted, mkdir '/read-only/ynab-cli-nodejs'`);
      });
      const config = await freshConfig();
      expect(config.getDefaultBudget()).toBeUndefined();
      // Nothing can be stored there, so there is nothing to clear
      expect(() => config.clearDefaultBudget()).not.toThrow();
      // Storing a default is what cannot work, and the error says what does
      expect(() => config.setDefaultBudget('b1')).toThrow(
        expect.objectContaining({
          statusCode: 500,
          message: expect.stringContaining('cannot be created here'),
          hint: expect.stringMatching(/YNAB_BUDGET_ID or pass --budget/),
        })
      );
    }
  );

  it('still fails on a config file that exists but is damaged, and says --budget works meanwhile', async () => {
    open.mockImplementation(() => {
      throw new SyntaxError('Unexpected token b in JSON at position 1\nat JSON.parse');
    });
    const config = await freshConfig();
    for (const use of [() => config.getDefaultBudget(), () => config.setDefaultBudget('b1'), () => config.clearDefaultBudget()]) {
      expect(use).toThrow(
        expect.objectContaining({
          statusCode: 500,
          message: 'The ynab-cli config file could not be read: Unexpected token b in JSON at position 1',
          hint: expect.stringMatching(/pass --budget <id-or-name> on each command; YNAB_BUDGET_ID alone does not help/),
        })
      );
    }
  });
});
