import { YnabCliError } from './errors.js';

// The validation of --splits and --transactions lives in ./operations/transaction-json.ts.

export function validateApiData(data: unknown): Record<string, unknown> {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new YnabCliError('API data must be an object', 400);
  }
  return data as Record<string, unknown>;
}
