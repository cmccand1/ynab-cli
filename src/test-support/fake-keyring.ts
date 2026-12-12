import { beforeEach, vi } from 'vitest';

// Loaded for every test file (vitest.config.ts setupFiles). Any test that reaches the real
// @napi-rs/keyring asks macOS for the user's stored YNAB token, and the Keychain answers with a
// password dialog for the node process. This in-memory stand-in starts empty, so code under test
// falls back to YNAB_API_KEY or "not logged in". A test file's own vi.mock of the module wins.
// vi.hoisted: vi.mock is moved to the top of the file, so its factory can only use hoisted values.
const store = vi.hoisted(() => new Map<string, string>());

vi.mock('@napi-rs/keyring', () => ({
  Entry: class {
    private readonly key: string;

    constructor(service: string, account: string) {
      this.key = `${service}/${account}`;
    }

    getPassword(): string | null {
      return store.get(this.key) ?? null;
    }

    setPassword(password: string): void {
      store.set(this.key, password);
    }

    deletePassword(): boolean {
      return store.delete(this.key);
    }
  },
}));

beforeEach(() => {
  store.clear();
});
