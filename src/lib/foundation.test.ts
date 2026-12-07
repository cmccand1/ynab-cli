import { describe, expect, it, vi } from 'vitest';
import { parseBooleanOption, parsePositiveIntegerOption, requireConfirmation, emptyToNull } from './command-utils.js';
import { addDays, daysBetween, monthRange, parseDate, parseMonth } from './dates.js';
import { dryRunResult } from './dry-run.js';
import { describeError, exitCodeFor, EXIT_CODES, YnabCliError } from './errors.js';
import { readJsonInput } from './input.js';
import { onlyActive, shapeItem, shapeList, validateListOptions } from './list.js';
import { isId } from './resolve.js';
import { applyFieldSelection, convertMilliunitsToAmounts, parseStatusFilter, raw } from './utils.js';

describe('describeError', () => {
  it('reports a CLI error with its status and hint', () => {
    expect(describeError(new YnabCliError('Bad month', 400, { hint: 'Use YYYY-MM' }))).toEqual({
      name: 'cli_error',
      detail: 'Bad month',
      statusCode: 400,
      hint: 'Use YYYY-MM',
    });
  });

  it('reports a YNAB API error under its own name, with the status from its name or id', () => {
    expect(describeError({ error: { id: '404.2', name: 'resource_not_found', detail: 'Account not found' } })).toMatchObject({
      name: 'resource_not_found',
      statusCode: 404,
    });
    expect(describeError({ error: { id: '409', name: 'something_new', detail: 'x' } }).statusCode).toBe(409);
    expect(describeError({ error: { name: 'something_new', detail: 'x' } }).statusCode).toBe(500);
  });

  it('adds the next step to authentication and rate-limit errors', () => {
    expect(describeError({ error: { id: '401', name: 'unauthorized', detail: 'Unauthorized' } }).hint).toContain('ynab auth login');
    expect(describeError({ error: { id: '429', name: 'too_many_requests', detail: 'Too many requests' } }).hint).toContain('200 requests per hour');
  });

  it('never reports a status of 1, and redacts tokens', () => {
    expect(describeError(new Error('boom'))).toEqual({ name: 'unknown_error', detail: 'boom', statusCode: 500 });
    expect(describeError('nope').statusCode).toBe(500);
    expect(describeError(new Error('Bearer abc123')).detail).not.toContain('abc123');
  });

  it('names network failures', () => {
    const error = Object.assign(new Error('The request failed'), { name: 'FetchError', cause: new Error('getaddrinfo ENOTFOUND') });
    expect(describeError(error)).toMatchObject({ name: 'network_error', statusCode: 503 });
  });
});

describe('exitCodeFor', () => {
  it('gives each kind of failure its own exit code', () => {
    expect(exitCodeFor(400)).toBe(EXIT_CODES.usage);
    expect(exitCodeFor(401)).toBe(EXIT_CODES.auth);
    expect(exitCodeFor(403)).toBe(EXIT_CODES.auth);
    expect(exitCodeFor(404)).toBe(EXIT_CODES.notFound);
    expect(exitCodeFor(409)).toBe(EXIT_CODES.conflict);
    expect(exitCodeFor(429)).toBe(EXIT_CODES.rateLimited);
    expect(exitCodeFor(500)).toBe(EXIT_CODES.error);
    expect(exitCodeFor(502)).toBe(EXIT_CODES.error);
  });
});

describe('dates', () => {
  it('accepts only real YYYY-MM-DD dates', () => {
    expect(parseDate('2026-03-01')).toBe('2026-03-01');
    for (const bad of ['10', '2026-13-45', '2026-02-30', 'tomorrow', '2026/03/01', '2026-3-1', '']) {
      expect(() => parseDate(bad)).toThrow('Use YYYY-MM-DD');
    }
  });

  it('parses a month as YYYY-MM, a date, or current', () => {
    expect(parseMonth('2026-03')).toBe('2026-03-01');
    expect(parseMonth('2026-03-17')).toBe('2026-03-01');
    expect(parseMonth('current')).toBe('current');
    expect(() => parseMonth('2026-13')).toThrow('Invalid month');
    expect(() => parseMonth('March')).toThrow('Invalid month');
  });

  it('does date arithmetic without time zone drift', () => {
    expect(monthRange('2026-02-01')).toEqual({ since: '2026-02-01', until: '2026-02-28' });
    expect(addDays('2026-03-01', -3)).toBe('2026-02-26');
    expect(daysBetween('2026-03-01', '2026-02-26')).toBe(3);
  });
});

describe('list shaping', () => {
  const rows = [
    { id: 'a', name: 'A', deleted: false },
    { id: 'b', name: 'B', deleted: true },
  ];

  it('returns a bare array, or a wrapper with server_knowledge on a delta', () => {
    expect(shapeList('payees', rows, 7, {})).toEqual(rows);
    expect(shapeList('payees', rows, 7, { lastKnowledge: 0 })).toEqual({ payees: rows, server_knowledge: 7 });
  });

  it('limits, then selects fields', () => {
    expect(shapeList('payees', rows, 7, { limit: 1, fields: 'id' })).toEqual([{ id: 'a' }]);
  });

  it('refuses a limit on a delta and a non-positive limit', () => {
    expect(() => validateListOptions({ limit: 1, lastKnowledge: 3 })).toThrow('--last-knowledge');
    expect(() => validateListOptions({ limit: 0 })).toThrow('--limit');
    expect(() => validateListOptions({ fields: ' , ' })).toThrow('--fields is empty');
  });

  it('rejects unknown fields and lists the real ones', () => {
    expect(() => applyFieldSelection(rows, 'id,nope')).toThrow(/Unknown field in --fields: nope\. Available: deleted, id, name/);
    expect(applyFieldSelection([], 'anything')).toEqual([]);
    expect(shapeItem(rows[0], 'name')).toEqual({ name: 'A' });
  });

  it('drops deleted rows only with --active', () => {
    expect(onlyActive(rows, undefined)).toHaveLength(2);
    expect(onlyActive(rows, true)).toEqual([rows[0]]);
    expect(onlyActive(rows, true, (r) => r.name === 'A')).toEqual([]);
  });
});

describe('amount conversion', () => {
  it('converts amounts but leaves raw() values exactly as they are', () => {
    const output = convertMilliunitsToAmounts({ amount: 12340, body: raw({ transaction: { amount: 12340 } }) });
    expect(JSON.parse(JSON.stringify(output))).toEqual({ amount: 12.34, body: { transaction: { amount: 12340 } } });
  });

  it('prints dry-run request bodies in milliunits and drops undefined fields', () => {
    const result = dryRunResult([{ method: 'POST', path: '/plans/b/transactions', body: { transaction: { amount: -5000, memo: undefined } } }], {
      amount: -5000,
    });
    expect(JSON.parse(JSON.stringify(convertMilliunitsToAmounts(result)))).toEqual({
      dry_run: true,
      requests: [{ method: 'POST', path: '/plans/b/transactions', body: { transaction: { amount: -5000 } } }],
      amount: -5,
    });
  });
});

describe('option parsers and helpers', () => {
  it('parses booleans, positive integers and cleared lists strictly', () => {
    expect(parseBooleanOption('TRUE')).toBe(true);
    expect(parseBooleanOption('false')).toBe(false);
    expect(() => parseBooleanOption('yes')).toThrow('Must be true or false.');
    expect(() => parseBooleanOption('some-id')).toThrow('=true');
    expect(parsePositiveIntegerOption('3')).toBe(3);
    expect(() => parsePositiveIntegerOption('0')).toThrow('Must be 1 or more.');
    expect(parseStatusFilter('cleared, Reconciled')).toEqual(['cleared', 'reconciled']);
    expect(() => parseStatusFilter('done')).toThrow("Invalid cleared status 'done'");
  });

  it('treats "" as clear', () => {
    expect(emptyToNull('')).toBeNull();
    expect(emptyToNull('x')).toBe('x');
    expect(emptyToNull(undefined)).toBeUndefined();
  });

  it('requires --yes for deletes and shows the command to run', () => {
    expect(() => requireConfirmation('payee', true)).not.toThrow();
    try {
      requireConfirmation('payee', false, 'ynab payees delete <payee> --yes');
      throw new Error('should have thrown');
    } catch (error) {
      expect(describeError(error)).toMatchObject({ statusCode: 400, hint: expect.stringContaining('ynab payees delete <payee> --yes') });
    }
  });

  it('recognizes YNAB IDs', () => {
    expect(isId('3f2504e0-4f89-41d3-9a0c-0305e82c3301')).toBe(true);
    expect(isId('Checking')).toBe(false);
  });
});

describe('readJsonInput', () => {
  it('reads inline JSON and @file, and explains bad JSON', async () => {
    expect(await readJsonInput('[{"a":1}]', '--transactions')).toEqual([{ a: 1 }]);
    await expect(readJsonInput('{nope', '--splits')).rejects.toThrow(/Invalid JSON in --splits.*@file.*stdin/);
    await expect(readJsonInput('@/no/such/file.json', '--data')).rejects.toThrow('Cannot read --data file');
    await expect(readJsonInput('  ', '--data')).rejects.toThrow('--data is empty');
  });

  it('refuses to wait on a terminal for stdin', async () => {
    const original = process.stdin.isTTY;
    Object.defineProperty(process.stdin, 'isTTY', { value: true, configurable: true });
    await expect(readJsonInput('-', '--data')).rejects.toThrow('stdin is a terminal');
    Object.defineProperty(process.stdin, 'isTTY', { value: original, configurable: true });
    vi.restoreAllMocks();
  });
});
