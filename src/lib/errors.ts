import type { YnabError } from '../types/index.js';
import { outputError } from './output.js';

/**
 * An error raised by the CLI itself (bad input, a failed check, an unsupported operation).
 *
 * `statusCode` says what kind of failure it is, using HTTP numbers so CLI and API errors
 * read the same: 400 invalid input, 401 not authenticated, 404 not found, 409 conflict or
 * failed precondition, 501 not supported by the YNAB API, 502 YNAB did not apply a write.
 * `hint` is one line telling the caller what to run or change next.
 */
export class YnabCliError extends Error {
  public readonly statusCode: number;
  public readonly hint?: string;
  /** The `name` reported in the error body; `cli_error` unless a more specific one is given */
  public readonly errorName: string;

  constructor(message: string, statusCode: number = 400, options: { hint?: string; name?: string } = {}) {
    super(message);
    this.name = 'YnabCliError';
    this.statusCode = statusCode;
    this.hint = options.hint;
    this.errorName = options.name ?? 'cli_error';
  }
}

/** The error object every failure is reported as, on the CLI (stderr) and over MCP. */
export interface ErrorBody {
  name: string;
  detail: string;
  statusCode: number;
  hint?: string;
}

/** Process exit codes. Every failure also writes an ErrorBody to stderr. */
export const EXIT_CODES = {
  success: 0,
  /** Unexpected failure: a YNAB server error, a network error, or a bug. */
  error: 1,
  /** Invalid usage or input (statusCode 400): fix the command and rerun. */
  usage: 2,
  /** Not authenticated or not allowed (401, 403). */
  auth: 3,
  /** The budget, account, category, payee or transaction does not exist (404). */
  notFound: 4,
  /** Conflict or failed precondition (409): it already exists, or a check refused the write. */
  conflict: 5,
  /** Rate limited by YNAB (429): wait, then retry. */
  rateLimited: 6,
} as const;

export function exitCodeFor(statusCode: number): number {
  if (statusCode === 400 || statusCode === 422) return EXIT_CODES.usage;
  if (statusCode === 401 || statusCode === 403) return EXIT_CODES.auth;
  if (statusCode === 404) return EXIT_CODES.notFound;
  if (statusCode === 409) return EXIT_CODES.conflict;
  if (statusCode === 429) return EXIT_CODES.rateLimited;
  return EXIT_CODES.error;
}

const ERROR_STATUS_CODES: Record<string, number> = {
  bad_request: 400,
  not_authorized: 401,
  unauthorized: 401,
  subscription_lapsed: 403,
  trial_expired: 403,
  unauthorized_scope: 403,
  data_limit_reached: 403,
  not_found: 404,
  resource_not_found: 404,
  conflict: 409,
  too_many_requests: 429,
  internal_server_error: 500,
  service_unavailable: 503,
};

export const RATE_LIMIT_HINT =
  'YNAB allows 200 requests per hour per token (rolling window). Wait a few minutes, then retry.';

export const NETWORK_HINT = 'Check the network connection, then retry.';

const API_ERROR_HINTS: Record<number, string> = {
  401: 'Run "ynab auth login", or set YNAB_API_KEY to a valid personal access token.',
  404: 'Check the ID. The matching list command shows valid IDs, for example "ynab accounts list".',
  429: RATE_LIMIT_HINT,
};

export function sanitizeErrorMessage(message: string): string {
  const sensitivePatterns = [
    /Bearer\s+[\w\-._~+/]+=*/gi,
    /token[=:]\s*[\w\-._~+/]+=*/gi,
    /api[_-]?key[=:]\s*[\w\-._~+/]+=*/gi,
    /authorization:\s*bearer\s+[\w\-._~+/]+=*/gi,
  ];

  let sanitized = message;
  for (const pattern of sensitivePatterns) {
    sanitized = sanitized.replace(pattern, '[REDACTED]');
  }

  return sanitized.length > 2000 ? `${sanitized.substring(0, 2000)}... (truncated)` : sanitized;
}

interface YnabApiError {
  name?: string;
  detail?: string;
  message?: string;
  id?: string;
}

function isErrorObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

export function sanitizeApiError(error: unknown): YnabError {
  if (!isErrorObject(error)) {
    return {
      name: 'api_error',
      detail: 'An error occurred',
      id: undefined,
    };
  }

  const apiError = error as YnabApiError;
  const detail = sanitizeErrorMessage(
    String(apiError.detail || apiError.message || 'An error occurred')
  );

  return {
    name: apiError.name || 'api_error',
    detail,
    id: apiError.id,
  };
}

/** YNAB error ids are the HTTP status, sometimes with a suffix ("404.2"). */
function statusFromApiError(error: YnabError): number {
  const byName = ERROR_STATUS_CODES[error.name];
  if (byName) return byName;
  const fromId = Number.parseInt(String(error.id ?? ''), 10);
  return fromId >= 400 && fromId <= 599 ? fromId : 500;
}

function isNetworkError(error: Record<string, unknown>): boolean {
  if (error.name === 'FetchError') return true;
  const code = String(error.code ?? '');
  return ['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET', 'ConnectionRefused', 'FailedToOpenSocket'].includes(code);
}

/**
 * Turn anything thrown into the one error shape. Used by the CLI (which prints it and exits)
 * and by the MCP server (which returns it as a tool error), so both report the same thing.
 */
export function describeError(error: unknown): ErrorBody {
  if (!isErrorObject(error)) {
    return { name: 'unknown_error', detail: 'An unexpected error occurred', statusCode: 500 };
  }

  // The SDK wraps anything its fetch throws in a FetchError; report what is inside
  if (error.name === 'FetchError' && error.cause instanceof YnabCliError) {
    return describeError(error.cause);
  }

  if (error instanceof YnabCliError) {
    return {
      name: error.errorName,
      detail: sanitizeErrorMessage(error.message),
      statusCode: error.statusCode,
      ...(error.hint ? { hint: error.hint } : {}),
    };
  }

  // The ynab SDK throws the API's JSON error body: { error: { id, name, detail } }
  if (error.error) {
    const apiError = sanitizeApiError(error.error);
    const statusCode = statusFromApiError(apiError);
    const hint = API_ERROR_HINTS[statusCode];
    return { name: apiError.name, detail: apiError.detail, statusCode, ...(hint ? { hint } : {}) };
  }

  if (isNetworkError(error)) {
    const cause = isErrorObject(error.cause) ? String(error.cause.message ?? '') : '';
    return {
      name: 'network_error',
      detail: sanitizeErrorMessage(`Could not reach the YNAB API${cause ? `: ${cause}` : ''}`),
      statusCode: 503,
      hint: NETWORK_HINT,
    };
  }

  // A 2xx answer the SDK could not read as JSON (a proxy page, a maintenance page)
  if (error instanceof SyntaxError) {
    return {
      name: 'api_error',
      detail: sanitizeErrorMessage(`YNAB answered with something that is not JSON: ${error.message}`),
      statusCode: 502,
      hint: 'Retry in a minute. "ynab api GET /user" shows whether the API is reachable.',
    };
  }

  return {
    name: 'unknown_error',
    detail: sanitizeErrorMessage(String(error.message || 'An unexpected error occurred')),
    statusCode: 500,
  };
}

/** Print the error as JSON on stderr and exit with the code for its kind. */
export function handleYnabError(error: unknown): never {
  const body = describeError(error);
  outputError(body);
  process.exit(exitCodeFor(body.statusCode));
  throw new Error('process.exit returned unexpectedly');
}
