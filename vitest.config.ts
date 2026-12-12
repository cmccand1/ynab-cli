import { defineConfig } from 'vitest/config';

// The tests bring their own stand-in for the YNAB API (src/test-support/fake-api.ts). A
// YNAB_API_URL exported to try the CLI by hand against a local server must not reach them:
// every request would go to that server's URL and match none of a test's routes.
export default defineConfig({
  test: {
    env: { YNAB_API_URL: '' },
    // Keeps every test away from the real OS keychain (and its macOS password dialog).
    setupFiles: ['src/test-support/fake-keyring.ts'],
  },
});
