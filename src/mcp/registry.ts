import { z } from 'zod/v3';
import { describeError, YnabCliError } from '../lib/errors.js';
import { toOutput } from '../lib/output.js';

/**
 * One MCP tool. A tool is a thin wrapper around the same operation function
 * (src/lib/operations) that the matching CLI command calls, so both validate, behave and
 * answer the same way. Parameter names are the CLI flag and argument names in camelCase.
 */
export interface ToolDefinition {
  /** Tool name, as verb_noun (list_accounts, create_transaction) */
  name: string;
  description: string;
  /** The CLI command this tool mirrors, for example "transactions list". Omit for MCP-only tools. */
  cli?: string;
  params: Record<string, z.ZodTypeAny>;
  /** Returns what the CLI command would print (amounts still in milliunits; they are converted on the way out) */
  // biome-ignore lint/suspicious/noExplicitAny: each tool narrows its own arguments
  run: (args: any) => Promise<unknown>;
  /** Return the result untouched, without converting amounts (raw API access) */
  raw?: boolean;
  /** Overrides the hints derived from the tool name (see toolAnnotations) */
  annotations?: ToolAnnotations;
}

/** The MCP behaviour hints a host uses to decide whether a call needs approval. */
export interface ToolAnnotations {
  readOnlyHint?: boolean;
  destructiveHint?: boolean;
  idempotentHint?: boolean;
  openWorldHint?: boolean;
}

const READ_TOOL = /^(list|get|search|summarize|find|check)_/;
/** Writes that only add something new */
const ADDITIVE_TOOL = /^(create|batch_create|import)_/;

/**
 * Hints derived from the tool name, so no tool is registered without them: reads are
 * read-only; creates are additive and not safe to repeat; every other write changes or
 * removes existing data (the MCP counterpart of the CLI's --yes on deletes) and, given the
 * same arguments, has no further effect when repeated.
 */
export function toolAnnotations(tool: ToolDefinition): ToolAnnotations {
  if (tool.annotations) return tool.annotations;
  if (READ_TOOL.test(tool.name)) return { readOnlyHint: true, openWorldHint: true };
  if (ADDITIVE_TOOL.test(tool.name)) {
    return { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  }
  return { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true };
}

export function toolResult(data: unknown, raw = false) {
  const body = raw ? data : toOutput(data);
  return { content: [{ type: 'text' as const, text: JSON.stringify(body ?? null) }] };
}

/** Errors use the same shape as the CLI's stderr: { error: { name, detail, statusCode, hint? } } */
export function toolError(error: unknown) {
  return {
    content: [{ type: 'text' as const, text: JSON.stringify({ error: describeError(error) }) }],
    isError: true as const,
  };
}

/** Parameter names from before the tools took the CLI's names, where a suffix rule does not find them. */
const FORMER_NAMES: Record<string, string> = {
  transactionid: 'id',
  scheduledtransactionid: 'id',
  categorygroupid: 'group',
  status: 'cleared',
  maxdays: 'days',
  budgeted: 'amount',
};

/** The parameter a caller most likely meant: dry_run for dryRun, budgetId for budget, sinceDate for since. */
function suggestParameter(given: string, names: string[]): string | undefined {
  const key = given.replace(/[^a-z0-9]/gi, '').toLowerCase();
  const former = FORMER_NAMES[key];
  if (former && names.includes(former)) return former;
  return names.find((name) => {
    const lower = name.toLowerCase();
    return key === lower || ['id', 'date', 'ofserver'].some((suffix) => key === lower + suffix);
  });
}

/**
 * Check a call's arguments against the tool's parameters. This is the MCP counterpart of
 * Commander's parsing: a missing or mistyped value is a 400 in the usual error shape, and
 * so is a parameter the tool does not have. Dropping an unknown parameter instead would
 * turn a misspelled dryRun into a real write, and a misspelled budget into the default one.
 */
export function parseToolArguments(tool: ToolDefinition, args: unknown): Record<string, unknown> {
  const parsed = z
    .object(tool.params)
    .strict()
    .safeParse(args ?? {});
  if (parsed.success) return parsed.data;

  const names = Object.keys(tool.params);
  const unknown: string[] = [];
  const problems: string[] = [];
  for (const issue of parsed.error.issues) {
    const where = issue.path.join('.');
    if (issue.code === 'unrecognized_keys') {
      unknown.push(...issue.keys);
    } else if (issue.code === 'invalid_type' && issue.received === 'undefined') {
      problems.push(`"${where}" is required`);
    } else {
      problems.push(where ? `"${where}": ${issue.message}` : issue.message);
    }
  }

  const parts: string[] = [];
  if (unknown.length > 0) {
    parts.push(`no parameter${unknown.length === 1 ? '' : 's'} ${unknown.map((key) => `"${key}"`).join(', ')}`);
  }
  parts.push(...problems);
  const detail =
    unknown.length > 0 && problems.length === 0
      ? `${tool.name} has ${parts[0]}.`
      : `Invalid arguments for ${tool.name}: ${parts.join('; ')}.`;

  const meant = unknown
    .map((key) => [key, suggestParameter(key, names)] as const)
    .filter(([, name]) => name !== undefined)
    .map(([key, name]) => `"${name}" instead of "${key}"`);
  const listed = names.map((name) => (tool.params[name].isOptional() ? name : `${name} (required)`));
  const hint =
    (meant.length > 0 ? `Did you mean ${meant.join(', ')}? ` : '') +
    (names.length > 0 ? `Parameters: ${listed.join(', ')}.` : 'This tool takes no parameters.') +
    ' Nothing was sent to YNAB.';
  throw new YnabCliError(detail, 400, { hint });
}

export async function runTool(tool: ToolDefinition, args: unknown) {
  try {
    return toolResult(await tool.run(parseToolArguments(tool, args)), tool.raw);
  } catch (error) {
    return toolError(error);
  }
}
