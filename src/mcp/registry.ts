import type { z } from 'zod/v3';
import { describeError } from '../lib/errors.js';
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

export async function runTool(tool: ToolDefinition, args: unknown) {
  try {
    return toolResult(await tool.run(args ?? {}), tool.raw);
  } catch (error) {
    return toolError(error);
  }
}
