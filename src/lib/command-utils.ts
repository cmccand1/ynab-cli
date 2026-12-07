import { InvalidArgumentError } from 'commander';
import { handleYnabError, YnabCliError } from './errors.js';

const PLAIN_DECIMAL = /^[+-]?(\d+(\.\d*)?|\.\d+)$/;

/** A plain decimal only: Number() would also take "0x10", "1e3" and " 5 ", which are almost always typos. */
export function parseNumberOption(value: string): number {
  if (!PLAIN_DECIMAL.test(value)) {
    throw new InvalidArgumentError('Must be a plain number, for example 12.50 or -21.40.');
  }
  return Number(value);
}

export function parseIntegerOption(value: string): number {
  if (!/^[+-]?\d+$/.test(value)) {
    throw new InvalidArgumentError('Must be a whole number.');
  }
  return Number(value);
}

export function parsePositiveIntegerOption(value: string): number {
  const parsed = parseIntegerOption(value);
  if (parsed < 1) {
    throw new InvalidArgumentError('Must be 1 or more.');
  }
  return parsed;
}

/** For options declared as `--flag [true|false]`: the bare flag means true. */
export function parseBooleanOption(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  if (normalized === 'true') return true;
  if (normalized === 'false') return false;
  throw new InvalidArgumentError(
    'Must be true or false. The bare flag means true; when another argument follows it, write the flag as =true or put it last.'
  );
}

export function withErrorHandling<TArgs extends unknown[], R>(
  fn: (...args: TArgs) => Promise<R>
): (...args: TArgs) => Promise<void> {
  return async (...args: TArgs) => {
    try {
      await fn(...args);
    } catch (error) {
      handleYnabError(error);
    }
  };
}

/**
 * Deletes never prompt: they need --yes (or --dry-run to preview). `example` is the
 * command to run, shown in the error.
 */
export function requireConfirmation(itemType: string, confirmed: boolean = false, example?: string): void {
  if (!confirmed) {
    throw new YnabCliError(`Deleting a ${itemType} cannot be undone, so it needs --yes.`, 400, {
      hint: `Add --yes to confirm, or --dry-run to preview${example ? `: ${example}` : '.'}`,
    });
  }
}

/** An empty string on a nullable field means "clear it": '' becomes null. */
export function emptyToNull<T extends string>(value: T | undefined): T | null | undefined {
  if (value === undefined) return undefined;
  return value.trim() === '' ? null : value;
}

export function buildUpdateObject<T>(
  options: T,
  mapping: Record<string, string>
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const optionsRecord = options as Record<string, unknown>;

  for (const [optionKey, targetKey] of Object.entries(mapping)) {
    if (optionsRecord[optionKey] !== undefined) {
      result[targetKey] = optionsRecord[optionKey];
    }
  }

  return result;
}
