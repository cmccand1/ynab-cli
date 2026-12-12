import { Entry } from '@napi-rs/keyring';
import { config } from './config.js';
import { YnabCliError } from './errors.js';

const SERVICE_NAME = 'ynab-cli';
const ACCOUNT_NAME = 'access-token';

const KEYCHAIN_HINT =
  'On Linux, install libsecret (sudo apt-get install libsecret-1-dev) and make sure the Secret Service ' +
  'is running and unlocked (gnome-keyring-daemon --unlock). Or skip the keychain: set YNAB_API_KEY ' +
  'to your personal access token.';

/** The first line of what the keychain library said: the rest is a backtrace. */
const reason = (error: unknown): string =>
  (error instanceof Error ? error.message : String(error)).split('\n')[0].trim();

let keyring: Entry | null | undefined = undefined;

export interface ResolvedCredential {
  token: string;
  source: 'keychain' | 'environment';
}

function getKeyring(): Entry | null {
  if (keyring !== undefined) {
    return keyring;
  }
  try {
    keyring = new Entry(SERVICE_NAME, ACCOUNT_NAME);
  } catch {
    keyring = null;
  }
  return keyring;
}

export function resetKeyringForTesting(): void {
  keyring = undefined;
}

export class AuthManager {
  async getAccessToken(): Promise<string | null> {
    const entry = getKeyring();
    if (entry) {
      try {
        return entry.getPassword();
      } catch {
        return null;
      }
    }
    return null;
  }

  async resolveCredential(): Promise<ResolvedCredential | null> {
    const keychainToken = await this.getAccessToken();
    if (keychainToken) {
      return { token: keychainToken, source: 'keychain' };
    }

    const environmentToken = process.env.YNAB_API_KEY;
    if (environmentToken) {
      return { token: environmentToken, source: 'environment' };
    }

    return null;
  }

  async setAccessToken(token: string): Promise<void> {
    const entry = getKeyring();
    if (!entry) {
      throw new YnabCliError('The OS keychain is not available, so the token cannot be stored.', 500, {
        hint: KEYCHAIN_HINT,
      });
    }
    try {
      entry.setPassword(token);
    } catch (error) {
      throw new YnabCliError(`The token could not be stored in the OS keychain: ${reason(error)}`, 500, {
        hint: KEYCHAIN_HINT,
      });
    }
  }

  /** Remove the stored token; true when there was one to remove. */
  async deleteAccessToken(): Promise<boolean> {
    const entry = getKeyring();
    if (!entry) return false;
    try {
      return entry.deletePassword();
    } catch (error) {
      throw new YnabCliError(`The token could not be removed from the OS keychain: ${reason(error)}`, 500, {
        hint: KEYCHAIN_HINT,
      });
    }
  }

  /**
   * Remove the stored token and the default budget; true when a token was removed. The
   * default budget is forgotten even when the keychain cannot be opened, so the half of a
   * logout that can be done is done before the failure is reported. A failure names the
   * half that was done, so the caller knows what is left.
   */
  async logout(): Promise<boolean> {
    let removed: boolean;
    try {
      removed = await this.deleteAccessToken();
    } catch (error) {
      try {
        config.clearDefaultBudget();
      } catch {
        // The keychain failure is the one to report: it says the token is still there
      }
      throw error;
    }
    try {
      config.clearDefaultBudget();
    } catch (error) {
      if (!(error instanceof YnabCliError)) throw error;
      const token = removed ? 'The stored token was removed' : 'There was no stored token to remove';
      throw new YnabCliError(`${token}, but the default budget is still set. ${error.message}`, error.statusCode, {
        hint: error.hint,
      });
    }
    return removed;
  }
}

export const auth = new AuthManager();
