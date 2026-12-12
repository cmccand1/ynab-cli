import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat.js';
import { YnabCliError } from './errors.js';

dayjs.extend(customParseFormat);

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_PATTERN = /^\d{4}-\d{2}$/;

/**
 * Parse a date given as YYYY-MM-DD. Anything else is rejected: guessing at "10" or
 * "07/01/2025" would silently pick a date the caller did not mean.
 */
export function parseDate(input: string): string {
  const value = input.trim();
  if (!DATE_PATTERN.test(value) || !dayjs(value, 'YYYY-MM-DD', true).isValid()) {
    throw new YnabCliError(`Invalid date "${input}". Use YYYY-MM-DD, for example 2026-03-01.`, 400);
  }
  return value;
}

/**
 * Parse a budget month: YYYY-MM, YYYY-MM-DD (the day is ignored) or "current".
 * Returns the first day of the month as YYYY-MM-DD, or "current", which the YNAB API accepts.
 */
export function parseMonth(input: string): string {
  const value = input.trim();
  if (value.toLowerCase() === 'current') return 'current';
  if (MONTH_PATTERN.test(value) && dayjs(`${value}-01`, 'YYYY-MM-DD', true).isValid()) {
    return `${value}-01`;
  }
  if (DATE_PATTERN.test(value) && dayjs(value, 'YYYY-MM-DD', true).isValid()) {
    return `${value.slice(0, 7)}-01`;
  }
  throw new YnabCliError(
    `Invalid month "${input}". Use YYYY-MM (for example 2026-03) or "current".`,
    400
  );
}

/**
 * The first day of the month YNAB calls "current": the calendar month in UTC, whatever the
 * machine's time zone. Computing it any other way would make "current" name two different
 * months around a month boundary, depending on whether YNAB or this CLI resolves it.
 */
export function currentMonth(): string {
  return `${new Date().toISOString().slice(0, 7)}-01`;
}

/** The first and last day of a month returned by parseMonth. */
export function monthRange(month: string): { since: string; until: string } {
  const first = dayjs(month === 'current' ? currentMonth() : month, 'YYYY-MM-DD', true);
  return { since: first.format('YYYY-MM-DD'), until: first.endOf('month').format('YYYY-MM-DD') };
}

export function todayDate(): string {
  return dayjs().format('YYYY-MM-DD');
}

/** Shift a YYYY-MM-DD date by a number of days, without time zone drift. */
export function addDays(date: string, days: number): string {
  return dayjs(date, 'YYYY-MM-DD', true).add(days, 'day').format('YYYY-MM-DD');
}

/** Whole days between two YYYY-MM-DD dates (absolute). */
export function daysBetween(a: string, b: string): number {
  return Math.abs(dayjs(a, 'YYYY-MM-DD', true).diff(dayjs(b, 'YYYY-MM-DD', true), 'day'));
}
