// Loaded only by `bun test` (see bunfig.toml). The tests are written for Vitest, which
// isolates each test file; Bun's own runner shares mocked modules between files, so the
// suite gives wrong results there. Stop with a pointer instead of a wall of failures.
console.error('This project runs its tests with Vitest. Use: bun run test');
process.exit(1);
