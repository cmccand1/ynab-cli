import { YnabCliError } from './errors.js';
import { applyFieldSelection, parseFieldList } from './utils.js';

/** The output options every list command takes. */
export interface ListOutputOptions {
  fields?: string;
  limit?: number;
  lastKnowledge?: number;
}

/** Check the output options. Call this before the first request so bad input fails fast. */
export function validateListOptions(options: ListOutputOptions): void {
  if (options.fields !== undefined) parseFieldList(options.fields);
  if (options.lastKnowledge !== undefined && (!Number.isInteger(options.lastKnowledge) || options.lastKnowledge < 0)) {
    throw new YnabCliError(`--last-knowledge must be a whole number of 0 or more (got ${options.lastKnowledge}).`, 400);
  }
  if (options.limit !== undefined) {
    if (!Number.isInteger(options.limit) || options.limit < 1) {
      throw new YnabCliError(`--limit must be a whole number of 1 or more (got ${options.limit}).`, 400);
    }
    if (options.lastKnowledge !== undefined) {
      // A truncated delta would hand back the new server_knowledge without all the changes
      throw new YnabCliError(
        '--limit cannot be combined with --last-knowledge: a delta cut short would lose changes.',
        400
      );
    }
  }
}

/**
 * Shape the rows of a list command the one way all lists do it:
 * --limit keeps the first rows, --fields narrows each row, and the result is a bare array,
 * or `{ <key>: rows, server_knowledge }` when --last-knowledge was passed.
 */
export function shapeList<T>(
  key: string,
  rows: T[],
  serverKnowledge: number | undefined,
  options: ListOutputOptions
): Partial<T>[] | Record<string, unknown> {
  validateListOptions(options);

  const limited = options.limit !== undefined ? rows.slice(0, options.limit) : rows;
  const selected = applyFieldSelection(limited, options.fields);

  if (options.lastKnowledge !== undefined) {
    return { [key]: selected, server_knowledge: serverKnowledge };
  }
  return selected;
}

/** Apply --fields to the single object a view command returns. */
export function shapeItem<T>(item: T, fields?: string): Partial<T> {
  return applyFieldSelection([item], fields)[0];
}

interface Removable {
  deleted?: boolean;
}

/** --active: drop deleted rows, plus whatever else the caller counts as not live. */
export function onlyActive<T extends Removable>(rows: T[], active: boolean | undefined, isInactive?: (row: T) => boolean): T[] {
  if (!active) return rows;
  return rows.filter((row) => !row.deleted && !(isInactive?.(row) ?? false));
}
