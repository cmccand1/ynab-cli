import type { OutputOptions } from '../types/index.js';
import type { ErrorBody } from './errors.js';
import { convertMilliunitsToAmounts, Raw } from './utils.js';

let globalOutputOptions: OutputOptions = {};

export function setOutputOptions(options: OutputOptions): void {
  globalOutputOptions = options;
}

/** The output of a command as it will be printed: amounts converted, raw() values untouched. */
export function toOutput(data: unknown): unknown {
  return convertMilliunitsToAmounts(data);
}

function stringify(data: unknown): string {
  // Raw values serialize through their toJSON()
  return globalOutputOptions.compact ? JSON.stringify(data) : JSON.stringify(data, null, 2);
}

/**
 * Write a result to stdout as JSON. Amount fields are converted from YNAB's milliunits to
 * currency units; wrap a value in raw() to print it exactly as it is.
 */
export function outputJson(data: unknown): void {
  // undefined is not JSON; print null so stdout always parses
  console.log(stringify(toOutput(data) ?? null));
}

/** Write an error to stderr as JSON: { "error": { name, detail, statusCode, hint? } }. */
export function outputError(error: ErrorBody): void {
  console.error(stringify({ error }));
}

export { Raw };
