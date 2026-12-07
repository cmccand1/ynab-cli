#!/usr/bin/env bun

import { handleYnabError } from './lib/errors.js';
import { setOutputOptions } from './lib/output.js';
import { createProgram } from './program.js';

// Usage errors are reported before any command hook runs, so honor --compact for them too
const argv = process.argv.slice(2);
if (argv.includes('--compact') || argv.includes('-c')) {
  setOutputOptions({ compact: true });
}

// Anything that escapes a command still leaves as the JSON error, never as a stack trace
process.on('uncaughtException', handleYnabError);
process.on('unhandledRejection', handleYnabError);

createProgram().parseAsync(process.argv).catch(handleYnabError);
