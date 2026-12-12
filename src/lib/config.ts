import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import Conf from 'conf';
import type { Config } from '../types/index.js';
import { YnabCliError } from './errors.js';

/** The config directory or file cannot be created or written (a read-only or missing home). */
const CANNOT_CREATE = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR']);

/**
 * When the failure means that no config file can exist here (a read-only or missing home):
 * the path that is missing, whose appearance would end that. Null when a config file is
 * there and cannot be used. That kind stays an error: the default budget in the file is
 * unknown, and may not be the one in YNAB_BUDGET_ID.
 */
function missingConfigPath(error: unknown): string | null {
  const { code = '', syscall = '', path = '' } = (error ?? {}) as { code?: string; syscall?: string; path?: string };
  if (!CANNOT_CREATE.has(code) || path === '') return null;
  // The directory could not be made, so nothing is in it
  if (syscall === 'mkdir') return path;
  // The file itself: a refused read means it is there
  if (basename(path) === 'config.json') return code === 'EACCES' || code === 'EPERM' ? null : path;
  // Anything else is the first write (to a temporary file beside config.json) failing
  const file = join(dirname(path), 'config.json');
  return existsSync(file) ? null : file;
}

const firstLine = (error: unknown): string => (error instanceof Error ? error.message : String(error)).split('\n')[0];

/** Nothing can be stored here, so nothing is: reads answer "no default", writes report it. */
class ConfigUnavailableError extends YnabCliError {}

/** A config file that is there and could be read, but not changed. */
function cannotWrite(error: unknown): YnabCliError {
  return new YnabCliError(`The ynab-cli config file could not be written: ${firstLine(error)}`, 500, {
    hint: 'Make config.json in the "ynab-cli-nodejs" folder of your user config directory writable, or pass --budget <id-or-name> on each command.',
  });
}

class ConfigManager {
  private conf: Conf<Config> | null = null;
  /**
   * Remembered, so that finding it out (which can take a second of write retries) happens
   * once and not on every budget lookup. It holds until the missing path appears: a
   * long-lived process (ynab mcp) must see a default that another process stores later.
   */
  private unavailable: { error: ConfigUnavailableError; missing: string } | null = null;

  /** Opened on first use, so a damaged config file is a reported error, not a crash at startup. */
  private store(): Conf<Config> {
    if (this.conf) return this.conf;
    if (this.unavailable) {
      if (!existsSync(this.unavailable.missing)) throw this.unavailable.error;
      this.unavailable = null;
    }
    try {
      this.conf = new Conf<Config>({
        projectName: 'ynab-cli',
        schema: {
          defaultBudget: { type: 'string' },
          version: { type: 'string', default: '1.0.0' },
        },
        defaults: { version: '1.0.0' },
      });
    } catch (error) {
      const reason = firstLine(error);
      const missing = missingConfigPath(error);
      if (missing !== null) {
        const unavailable = new ConfigUnavailableError(`The ynab-cli config file cannot be created here: ${reason}`, 500, {
          hint: 'The default budget is kept in a config file, which this environment does not allow. Set YNAB_BUDGET_ID or pass --budget <id-or-name> on each command instead.',
        });
        this.unavailable = { error: unavailable, missing };
        throw unavailable;
      }
      throw new YnabCliError(`The ynab-cli config file could not be read: ${reason}`, 500, {
        hint: 'Fix or delete config.json in the "ynab-cli-nodejs" folder of your user config directory, then set the default budget again with "ynab budgets set-default <budget>". Until then pass --budget <id-or-name> on each command; YNAB_BUDGET_ID alone does not help, because the config file is read first.',
      });
    }
    return this.conf;
  }

  /**
   * The stored default budget. Where no config file can exist there is no stored default,
   * so a setup that only uses YNAB_API_KEY and YNAB_BUDGET_ID works on a read-only system.
   * A config file that exists but is damaged or unreadable is still an error: the default
   * it holds may not be the budget in YNAB_BUDGET_ID.
   */
  getDefaultBudget(): string | undefined {
    try {
      return this.store().get('defaultBudget');
    } catch (error) {
      if (error instanceof ConfigUnavailableError) return undefined;
      throw error;
    }
  }

  setDefaultBudget(budgetId: string): void {
    // Asked to store something: look again, in case the directory has become writable
    this.unavailable = null;
    const store = this.store();
    try {
      store.set('defaultBudget', budgetId);
    } catch (error) {
      throw cannotWrite(error);
    }
  }

  clearDefaultBudget(): void {
    let store: Conf<Config>;
    try {
      store = this.store();
    } catch (error) {
      // Nothing could have been stored, so there is nothing to clear
      if (error instanceof ConfigUnavailableError) return;
      throw error;
    }
    // Nothing stored is nothing to write, which matters where the file is read-only
    if (!store.has('defaultBudget')) return;
    try {
      store.delete('defaultBudget');
    } catch (error) {
      throw cannotWrite(error);
    }
  }

  clear(): void {
    const store = this.store();
    try {
      store.clear();
    } catch (error) {
      throw cannotWrite(error);
    }
  }
}

export const config = new ConfigManager();
