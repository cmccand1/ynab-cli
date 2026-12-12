// Rewrites the generated command reference in README.md from the real command tree.
// Run with: bun run docs
import { readFileSync, writeFileSync } from 'node:fs';
import { renderCommandReference, replaceCommandReference } from '../src/lib/command-reference.js';
import { TOOLS } from '../src/mcp/server.js';
import { createProgram } from '../src/program.js';

const path = new URL('../README.md', import.meta.url);
const before = readFileSync(path, 'utf8');
const after = replaceCommandReference(before, renderCommandReference(createProgram(), TOOLS));
if (after === before) {
  console.error('README.md is up to date.');
} else {
  writeFileSync(path, after);
  console.error('README.md command reference updated.');
}
