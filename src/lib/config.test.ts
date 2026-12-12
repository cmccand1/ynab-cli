import { beforeEach, describe, expect, it, vi } from 'vitest';

// What opening the config store does: return a store, or throw as the conf package would
const open = vi.fn();

vi.mock('conf', () => ({
  default: function () {
    return open();
  },
}));

// Whether a config.json is on disk, for the one case that asks
const existsSync = vi.fn();
vi.mock('node:fs', () => ({ existsSync: (path: string) => existsSync(path) }));

const DIR = '/home/someone/.config/ynab-cli-nodejs';

/** A file system error as Node raises it: the code, the call that failed and the path it failed on. */
const fsError = (code: string, syscall: string, path: string) =>
  Object.assign(new Error(`${code}: it failed, ${syscall} '${path}'`), { code, syscall, path });

async function freshConfig() {
  vi.resetModules();
  return (await import('./config.js')).config;
}

describe('the config store', () => {
  beforeEach(() => {
    open.mockReset();
    existsSync.mockReset().mockReturnValue(false);
  });

  it('reads and writes the default budget', async () => {
    const values = new Map<string, string>();
    open.mockReturnValue({
      get: (key: string) => values.get(key),
      has: (key: string) => values.has(key),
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

  it.each([
    ['the directory cannot be made', fsError('EACCES', 'mkdir', DIR)],
    ['the directory cannot be made on a read-only file system', fsError('EROFS', 'mkdir', '/home/someone/.config')],
    ['the directory cannot be made under a missing parent', fsError('ENOENT', 'mkdir', DIR)],
    ['the config home is a file', fsError('ENOTDIR', 'open', `${DIR}/config.json`)],
    ['the first config file cannot be written', fsError('EACCES', 'open', `${DIR}/config.json.tmp-1234`)],
    ['the first config file cannot be written (EPERM)', fsError('EPERM', 'open', `${DIR}/config.json.tmp-1234`)],
  ])(
    'has no stored default where no config file can exist (%s), so YNAB_BUDGET_ID is used',
    async (_what, failure) => {
      open.mockImplementation(() => {
        throw failure;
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

  it.each([
    ['cannot be read', fsError('EACCES', 'open', `${DIR}/config.json`), false],
    ['cannot be read (EPERM)', fsError('EPERM', 'open', `${DIR}/config.json`), false],
    ['is there but cannot be rewritten', fsError('EACCES', 'open', `${DIR}/config.json.tmp-1234`), true],
    ['fails in a way that names no path', Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }), false],
  ])(
    'still fails when a config file %s: the default it holds is unknown, and is not replaced by YNAB_BUDGET_ID',
    async (_what, failure, fileExists) => {
      open.mockImplementation(() => {
        throw failure;
      });
      existsSync.mockReturnValue(fileExists);
      const config = await freshConfig();
      for (const use of [() => config.getDefaultBudget(), () => config.clearDefaultBudget(), () => config.setDefaultBudget('b1')]) {
        expect(use).toThrow(
          expect.objectContaining({ statusCode: 500, message: expect.stringContaining('could not be read') })
        );
      }
      if (fileExists) expect(existsSync).toHaveBeenCalledWith(`${DIR}/config.json`);
    }
  );

  it('finds out once that no config file can exist, and looks again only when asked to store a default', async () => {
    open.mockImplementation(() => {
      throw fsError('EACCES', 'open', `${DIR}/config.json.tmp-1234`);
    });
    const config = await freshConfig();
    expect(config.getDefaultBudget()).toBeUndefined();
    expect(config.getDefaultBudget()).toBeUndefined();
    config.clearDefaultBudget();
    expect(open).toHaveBeenCalledTimes(1);

    // The directory has become writable: storing a default works, and is then read back
    const values = new Map<string, string>();
    open.mockReset().mockReturnValue({
      get: (key: string) => values.get(key),
      has: (key: string) => values.has(key),
      set: (key: string, value: string) => values.set(key, value),
      delete: (key: string) => values.delete(key),
    });
    config.setDefaultBudget('b1');
    expect(config.getDefaultBudget()).toBe('b1');
  });

  it('sees a default that another process stores later, as a long-lived MCP server must', async () => {
    open.mockImplementation(() => {
      throw fsError('EACCES', 'open', `${DIR}/config.json.tmp-1234`);
    });
    const config = await freshConfig();
    expect(config.getDefaultBudget()).toBeUndefined();

    // The directory became writable and "ynab budgets set-default" was run in a terminal
    existsSync.mockImplementation((path: string) => path === `${DIR}/config.json`);
    const values = new Map([['defaultBudget', 'b2']]);
    open.mockReset().mockReturnValue({
      get: (key: string) => values.get(key),
      has: (key: string) => values.has(key),
      delete: (key: string) => values.delete(key),
    });
    expect(config.getDefaultBudget()).toBe('b2');
    config.clearDefaultBudget();
    expect(values.has('defaultBudget')).toBe(false);
  });

  it('reports a config file that can be read but not changed, and writes nothing when there is nothing to clear', async () => {
    const values = new Map<string, string>();
    const refuse = () => {
      throw fsError('EACCES', 'open', `${DIR}/config.json.tmp-1234`);
    };
    const write = vi.fn(refuse);
    open.mockReturnValue({
      get: (key: string) => values.get(key),
      has: (key: string) => values.has(key),
      set: write,
      delete: write,
    });
    const config = await freshConfig();

    // No default is stored: clearing it has nothing to write
    expect(() => config.clearDefaultBudget()).not.toThrow();
    expect(write).not.toHaveBeenCalled();

    const cannotWrite = expect.objectContaining({
      statusCode: 500,
      message: expect.stringMatching(/^The ynab-cli config file could not be written: EACCES/),
      hint: expect.stringContaining('pass --budget <id-or-name>'),
    });
    expect(() => config.setDefaultBudget('b1')).toThrow(cannotWrite);
    values.set('defaultBudget', 'b2');
    expect(() => config.clearDefaultBudget()).toThrow(cannotWrite);
    // The stored default is still what is read
    expect(config.getDefaultBudget()).toBe('b2');
  });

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
