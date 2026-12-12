import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { REFERENCE_END, REFERENCE_START, renderCommandReference } from './lib/command-reference.js';
import { TOOLS } from './mcp/server.js';
import { createProgram } from './program.js';

const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8');

describe('README.md', () => {
  it('has an up-to-date command reference (run "bun run docs" to regenerate)', () => {
    const start = readme.indexOf(REFERENCE_START);
    const end = readme.indexOf(REFERENCE_END);
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const current = readme.slice(start + REFERENCE_START.length, end).trim();
    expect(current).toBe(renderCommandReference(createProgram(), TOOLS));
  });

  it('only shows commands that exist in its examples', () => {
    const program = createProgram();
    const known = new Set<string>();
    const walk = (command: ReturnType<typeof createProgram>, path: string): void => {
      known.add(path);
      for (const child of command.commands) walk(child, `${path} ${child.name()}`.trim());
    };
    walk(program, '');

    const groups = new Set(program.commands.map((c) => c.name()));
    const unknown: string[] = [];
    for (const match of readme.matchAll(/(?:^|[\s`(|])ynab ([a-z][a-z-]*)(?: ([a-z][a-z-]*))?/gm)) {
      const [, group, sub] = match;
      if (!groups.has(group)) {
        unknown.push(`ynab ${group}`);
        continue;
      }
      const parent = program.commands.find((c) => c.name() === group)!;
      if (parent.commands.length > 0 && sub !== undefined && !known.has(`${group} ${sub}`)) {
        unknown.push(`ynab ${group} ${sub}`);
      }
    }
    expect([...new Set(unknown)]).toEqual([]);
  });

  it('only uses flags that the command has', () => {
    const program = createProgram();
    const find = (words: string[]) => {
      let command = program;
      for (const word of words) {
        const next = command.commands.find((c) => c.name() === word);
        if (!next) break;
        command = next;
      }
      return command;
    };

    const wrong: string[] = [];
    for (const line of readme.split('\n')) {
      const match = line.match(/^\$? ?(?:cat \S+ \| |echo \S+ \| )?ynab ((?:[a-z][a-z-]*\s*){1,2})(.*)$/);
      if (!match) continue;
      const command = find(match[1].trim().split(/\s+/));
      if (command === program) continue;
      const known = new Set(['--compact', '--help', ...command.options.map((o) => o.long)]);
      // Drop quoted values and trailing comments so only real flags remain
      const rest = match[2].replace(/'[^']*'|"[^"]*"/g, '').replace(/\s#.*$/, '');
      for (const flag of rest.match(/(?<=^|\s)--[a-z][a-z-]*/g) ?? []) {
        if (!known.has(flag)) wrong.push(`${line.trim()}  ->  ${flag}`);
      }
    }
    expect(wrong).toEqual([]);
  });
});
