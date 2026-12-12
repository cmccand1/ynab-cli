import { existsSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import Conf from 'conf';
import type { Config } from '../types/index.js';
import { YnabCliError } from './errors.js';

/** The config directory or file cannot be created or written (a read-only or missing home). */
const CANNOT_CREATE = new Set(['EACCES', 'EPERM', 'EROFS', 'ENOENT', 'ENOTDIR']);

/**
 * Whether the failure means that no config file can exist here (a read-only or missing
 * home), as opposed to a config file that is there and cannot be used. The second kind
 * stays an error: the default budget in that file is unknown, and may not be the one in
 * YNAB_BUDGET_ID.
 */
function noConfigCanExist(error: unknown): boolean {
  const { code = '', syscall = '', path = '' } = (error ?? {}) as { code?: string; syscall?: string; path?: string };
  if (!CANNOT_CREATE.has(code) || path === '') return false;
  // The directory could not be made, so nothing is in it
  if (syscall === 'mkdir') return true;
  // The file itself: a refused read means it is there
  if (basename(path) === 'config.json') return code !== 'EACCES' && code !== 'EPERM';
  // Anything else is the first write (to a temporary file beside config.json) failing
  return !existsSync(join(dirname(path), 'config.json'));
}

/** Nothing can be stored here, so nothing is: reads answer "no default", writes report it. */
class ConfigUnavailableError extends YnabCliError {}

class ConfigManager {
  private conf: Conf<Config> | null = null;
  /** Remembered, so that finding it out (which can take a second of retries) happens once */
  private unavailable: ConfigUnavailableError | null = null;

  /** Opened on first use, so a damaged config file is a reported error, not a crash at startup. */
  private store(): Conf<Config> {
    if (this.conf) return this.conf;
    if (this.unavailable) throw this.unavailable;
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
      const reason = (error instanceof Error ? error.message : String(error)).split('\n')[0];
      if (noConfigCanExist(error)) {
        this.unavailable = new ConfigUnavailableError(`The ynab-cli config file cannot be created here: ${reason}`, 500, {
          hint: 'The default budget is kept in a config file, which this environment does not allow. Set YNAB_BUDGET_ID or pass --budget <id-or-name> on each command instead.',
        });
        throw this.unavailable;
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
    this.store().set('defaultBudget', budgetId);
  }

  clearDefaultBudget(): void {
    try {
      this.store().delete('defaultBudget');
    } catch (error) {
      // Nothing could have been stored, so there is nothing to clear
      if (!(error instanceof ConfigUnavailableError)) throw error;
    }
  }

  clear(): void {
    this.store().clear();
  }
}

export const config = new ConfigManager();
