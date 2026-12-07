import Conf from 'conf';
import type { Config } from '../types/index.js';
import { YnabCliError } from './errors.js';

class ConfigManager {
  private conf: Conf<Config> | null = null;

  /** Opened on first use, so a damaged config file is a reported error, not a crash at startup. */
  private store(): Conf<Config> {
    if (this.conf) return this.conf;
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
      throw new YnabCliError(
        `The ynab-cli config file could not be read: ${error instanceof Error ? error.message : String(error)}`,
        500,
        {
          hint: 'Fix or delete config.json in the "ynab-cli-nodejs" folder of your user config directory, then set the default budget again with "ynab budgets set-default <budget>". Passing --budget or setting YNAB_BUDGET_ID does not avoid this.',
        }
      );
    }
    return this.conf;
  }

  getDefaultBudget(): string | undefined {
    return this.store().get('defaultBudget');
  }

  setDefaultBudget(budgetId: string): void {
    this.store().set('defaultBudget', budgetId);
  }

  clearDefaultBudget(): void {
    this.store().delete('defaultBudget');
  }

  clear(): void {
    this.store().clear();
  }
}

export const config = new ConfigManager();
