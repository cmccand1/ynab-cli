import type { Command, Option } from 'commander';
import { describe, expect, it } from 'vitest';
import { TOOLS } from './mcp/server.js';
import { createProgram } from './program.js';

/**
 * The rules every command follows, checked against the real command tree and MCP tool list.
 * A new command or tool that breaks one of them fails here. Run one resource with, for
 * example:  bun run test src/conventions.test.ts -t "payees "
 */

interface Leaf {
  path: string;
  command: Command;
}

function leaves(command: Command, prefix = ''): Leaf[] {
  const visible = command.commands.filter((c) => c.name() !== 'help');
  if (visible.length === 0) return [{ path: prefix.trim(), command }];
  return visible.flatMap((c) => leaves(c, `${prefix} ${c.name()}`));
}

function helpText(command: Command): string {
  let text = '';
  command.configureOutput({ writeOut: (s) => (text += s), writeErr: (s) => (text += s) });
  command.outputHelp();
  return text;
}

const program = createProgram();
const ALL = leaves(program);
const byPath = new Map(ALL.map((leaf) => [leaf.path, leaf.command]));

const visibleOptions = (command: Command): Option[] => command.options.filter((o) => !o.hidden);
const hasOption = (command: Command, long: string): boolean => command.options.some((o) => o.long === long);

/**
 * Commands that take no --budget: they only touch local state or the token, or (budgets
 * view/settings) take the budget as their argument.
 */
const NO_BUDGET = new Set([
  'budgets view',
  'budgets settings',
  'auth login',
  'auth status',
  'auth logout',
  'user info',
  'budgets list',
  'budgets set-default',
  'budgets get-default',
  'budgets clear-default',
  'mcp',
]);

/** Commands that write to YNAB: each must offer --dry-run. */
const WRITE_VERBS = /^(create|create-group|update|update-group|delete|budget|split|batch-create|batch-update|approve|reconcile)$/;
const isWrite = (path: string): boolean => path === 'api' || WRITE_VERBS.test(path.split(' ').pop() ?? '');

/** Commands that return a list: each must offer --fields and --limit. */
const isList = (path: string): boolean =>
  /(^| )(list|transactions|locations|search|groups)$/.test(path) && path !== 'transactions';

/** Commands that return one entity: each must offer --fields. */
const isView = (path: string): boolean => /(^| )(view|settings|location)$/.test(path);

/**
 * Commands that are none of the three: they return one object that is not a YNAB entity,
 * touch only local state, or explain an API gap. The rules above find a command by its
 * name, so a new command whose name they do not know must be added to one of them or
 * listed here; "is one of a kind" below fails until it is.
 */
const OTHER = new Set([
  'auth login',
  'auth status',
  'auth logout',
  'user info',
  'budgets set-default',
  'budgets get-default',
  'budgets clear-default',
  'categories hide',
  'categories unhide',
  'transactions import',
  'transactions summary', // an object of totals
  'transactions find-transfers', // an object holding the candidates
  'mcp',
]);

/** CLI commands with no MCP tool, and why. */
const CLI_ONLY = new Set([
  'auth login', // stores a secret; not something a tool call should do
  'auth logout',
  'budgets set-default', // local CLI configuration
  'budgets get-default',
  'budgets clear-default',
  'categories hide', // exist only to explain that the YNAB API cannot do this
  'categories unhide',
  'transactions import', // exists only to explain that YNAB retired the endpoint
  'mcp',
]);

/** MCP tools with no CLI command. */
const MCP_ONLY = new Set(['search_tools']);

/** CLI flags that have no MCP parameter. */
const CLI_ONLY_FLAGS = new Set([
  'yes', // the MCP host's approval of the call is the confirmation
  'token',
]);

describe('every command', () => {
  it.each(ALL.map((leaf) => [leaf.path, leaf.command] as const))('%s has a description and examples in --help', (_path, command) => {
    expect(command.description().trim()).not.toBe('');
    const help = helpText(command);
    expect(help).toContain('Examples:');
    expect(help).toMatch(/Examples:\n {2}ynab /);
    // Examples live in their own section, not inside the description
    expect(command.description()).not.toMatch(/Examples?:/);
  });

  it.each(ALL.map((leaf) => leaf.path))('%s is one of a kind: a write, a list, a view, or listed as none of them', (path) => {
    const kinds = [isWrite(path), isList(path), isView(path), OTHER.has(path)].filter(Boolean);
    expect(kinds).toHaveLength(1);
  });

  it('lists no command as an exception that does not exist', () => {
    for (const path of [...OTHER, ...NO_BUDGET, ...CLI_ONLY]) expect(byPath.has(path), path).toBe(true);
  });

  it.each(ALL.filter((leaf) => !NO_BUDGET.has(leaf.path)).map((leaf) => [leaf.path, leaf.command] as const))(
    '%s takes -b, --budget <id-or-name>',
    (_path, command) => {
      const budget = command.options.find((o) => o.long === '--budget');
      expect(budget?.flags).toBe('-b, --budget <id-or-name>');
    }
  );

  it.each(ALL.filter((leaf) => isWrite(leaf.path)).map((leaf) => [leaf.path, leaf.command] as const))(
    '%s (a write) offers --dry-run',
    (_path, command) => {
      expect(hasOption(command, '--dry-run')).toBe(true);
    }
  );

  it.each(ALL.filter((leaf) => /(^| )delete$/.test(leaf.path)).map((leaf) => [leaf.path, leaf.command] as const))(
    '%s (a delete) requires -y, --yes',
    (_path, command) => {
      expect(command.options.find((o) => o.long === '--yes')?.flags).toBe('-y, --yes');
    }
  );

  it.each(ALL.filter((leaf) => isList(leaf.path)).map((leaf) => [leaf.path, leaf.command] as const))(
    '%s (a list) offers --fields and --limit',
    (_path, command) => {
      expect(hasOption(command, '--fields')).toBe(true);
      expect(hasOption(command, '--limit')).toBe(true);
    }
  );

  it.each(ALL.filter((leaf) => isView(leaf.path)).map((leaf) => [leaf.path, leaf.command] as const))(
    '%s (a view) offers --fields',
    (_path, command) => {
      expect(hasOption(command, '--fields')).toBe(true);
    }
  );
});

describe('flags mean the same thing everywhere', () => {
  /**
   * The same long flag must have the same shape (short flag, value placeholder) on every
   * command. --cleared is the one exception: a write sets one status, a filter takes several.
   */
  const ALLOWED_SHAPES: Record<string, string[]> = {
    '--cleared': ['--cleared <status>', '--cleared <statuses>'],
  };

  it('uses one shape per flag', () => {
    const shapes = new Map<string, Map<string, string[]>>();
    for (const { path, command } of ALL) {
      for (const option of visibleOptions(command)) {
        if (!option.long) continue;
        const byShape = shapes.get(option.long) ?? new Map<string, string[]>();
        byShape.set(option.flags, [...(byShape.get(option.flags) ?? []), path]);
        shapes.set(option.long, byShape);
      }
    }
    const conflicts: string[] = [];
    for (const [long, byShape] of shapes) {
      const found = [...byShape.keys()];
      const allowed = ALLOWED_SHAPES[long];
      if (allowed ? found.some((f) => !allowed.includes(f)) : found.length > 1) {
        conflicts.push(`${long}: ${[...byShape.entries()].map(([flags, paths]) => `"${flags}" (${paths.join(', ')})`).join(' vs ')}`);
      }
    }
    expect(conflicts).toEqual([]);
  });

  it('never names, in the help of an option, a flag its command does not have', () => {
    // Shared wording is written once and used by many commands: it must be true on each
    const offenders = ALL.flatMap(({ path, command }) =>
      visibleOptions(command).flatMap((option) =>
        [...option.description.matchAll(/(?<![\w"-])--[a-z][a-z-]*/g)]
          .map((match) => match[0])
          .filter((flag) => !hasOption(command, flag) && flag !== '--help')
          .map((flag) => `${path} ${option.long}: ${flag}`)
      )
    );
    expect(offenders).toEqual([]);
  });

  it('never uses an -id suffix for a flag that takes an ID or a name', () => {
    const offenders = ALL.flatMap(({ path, command }) =>
      visibleOptions(command)
        .filter((o) => /^--(account|category|payee|group|category-group|budget)-id$/.test(o.long ?? ''))
        .map((o) => `${path} ${o.long}`)
    );
    expect(offenders).toEqual([]);
  });
});

describe('MCP tools mirror the CLI', () => {
  const camel = (name: string): string => name.replace(/-([a-z])/g, (_m, c: string) => c.toUpperCase());

  it('has unique tool names', () => {
    const names = TOOLS.map((t) => t.name);
    expect(new Set(names).size).toBe(names.length);
  });

  it('gives every CLI command a tool, or a stated reason not to', () => {
    const covered = new Set(TOOLS.map((t) => t.cli).filter(Boolean));
    const missing = ALL.map((leaf) => leaf.path).filter((path) => !covered.has(path) && !CLI_ONLY.has(path));
    expect(missing).toEqual([]);
  });

  it('maps every tool to a real CLI command, or is listed as MCP-only', () => {
    const orphans = TOOLS.filter((t) => (t.cli ? !byPath.has(t.cli) : !MCP_ONLY.has(t.name))).map((t) => t.name);
    expect(orphans).toEqual([]);
  });

  it.each(TOOLS.filter((t) => t.cli && byPath.has(t.cli)).map((t) => [t.name, t] as const))(
    '%s takes the same inputs as its command',
    (_name, tool) => {
      const command = byPath.get(tool.cli!)!;
      const cliInputs = [
        ...command.registeredArguments.map((a) => camel(a.name())),
        ...visibleOptions(command)
          .map((o) => o.attributeName())
          .filter((name) => !CLI_ONLY_FLAGS.has(name)),
      ].sort();
      expect(Object.keys(tool.params).sort()).toEqual(cliInputs);
    }
  );

  it('never names, in the help of a tool or a parameter, a flag the tool has no parameter for', () => {
    // The same rule as for CLI options: shared wording must be true on every tool that uses it
    const offenders = TOOLS.flatMap((tool) =>
      [
        ['description', tool.description] as const,
        ...Object.entries(tool.params).map(([name, schema]) => [name, schema.description ?? ''] as const),
      ].flatMap(([where, text]) =>
        [...text.matchAll(/(?<![\w"-])--[a-z][a-z-]*/g)]
          .map((match) => match[0])
          .filter((flag) => !(camel(flag.slice(2)) in tool.params))
          .map((flag) => `${tool.name} ${where}: ${flag}`)
      )
    );
    expect(offenders).toEqual([]);
  });
});
