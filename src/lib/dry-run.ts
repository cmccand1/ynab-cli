import { client } from './api-client.js';
import { raw, type Raw } from './utils.js';

export type WriteMethod = 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type HttpMethod = 'GET' | WriteMethod;

/** One API request a command would send. */
export interface PlannedRequest {
  method: HttpMethod;
  /** Full API path, for example /plans/<budget-id>/transactions */
  path: string;
  body?: unknown;
}

/**
 * Describe a write under the budget without sending it. `path` is relative to the budget,
 * for example '/transactions/<id>'. The result can be replayed with `ynab api`.
 */
export async function planRequest(
  method: WriteMethod,
  path: string,
  body?: unknown,
  budgetId?: string
): Promise<PlannedRequest> {
  const id = await client.getBudgetId(budgetId);
  return {
    method,
    path: `/plans/${id}${path}`,
    ...(body !== undefined ? { body } : {}),
  };
}

export interface DryRunResult {
  dry_run: true;
  requests: Array<{ method: HttpMethod; path: string; body?: Raw }>;
  [context: string]: unknown;
}

/**
 * The result every `--dry-run` returns: the exact API requests, in order, that the command
 * would send, plus whatever context helps the caller judge them. Request bodies are printed
 * as they would be sent (amounts in milliunits); context fields are in currency units like
 * all other output.
 */
export function dryRunResult(requests: PlannedRequest[], context: Record<string, unknown> = {}): DryRunResult {
  return {
    dry_run: true,
    requests: requests.map((request) => ({
      method: request.method,
      path: request.path,
      // Round-trip through JSON so the preview shows what is sent: undefined fields dropped
      ...(request.body !== undefined ? { body: raw(JSON.parse(JSON.stringify(request.body))) } : {}),
    })),
    ...context,
  };
}
