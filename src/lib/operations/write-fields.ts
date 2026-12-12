import { YnabCliError } from '../errors.js';
import { parseDate } from '../dates.js';
import { resolveAccountId, resolveCategoryId, resolvePayeeId } from '../resolve.js';
import { amountToMilliunits, FLAG_COLORS, type FlagColor } from '../utils.js';

/**
 * The inputs that transactions and scheduled transactions share, named as the CLI flags.
 * An empty string clears memo, category, payee and flag color (sent as null).
 */
export interface SharedWriteInput {
  account?: string;
  date?: string;
  amount?: number;
  payee?: string;
  payeeName?: string;
  category?: string;
  memo?: string;
  flagColor?: string;
  budget?: string;
}

/**
 * The same inputs as YNAB's save bodies name them. Only what the caller passed is present,
 * except that a payee name always comes with `payee_id: null` (see buildSharedWriteFields).
 */
export interface SharedWriteFields {
  account_id?: string;
  date?: string;
  amount?: number;
  payee_id?: string | null;
  payee_name?: string;
  category_id?: string | null;
  memo?: string | null;
  flag_color?: FlagColor | null;
}

/** Amount in currency units to milliunits, refusing anything that is not a finite number. */
export function toMilliunits(amount: unknown, what = 'Amount'): number {
  if (typeof amount !== 'number' || !Number.isFinite(amount)) {
    throw new YnabCliError(`${what} must be a number in currency units, for example -21.40.`, 400);
  }
  // YNAB stores thousandths; anything finer would be rounded away without a word
  const thousandths = amount * 1000;
  if (Math.abs(thousandths - Math.round(thousandths)) > Math.max(1e-6, Math.abs(thousandths) * 1e-12)) {
    throw new YnabCliError(`${what} ${amount} has more than three decimal places.`, 400);
  }
  return amountToMilliunits(amount);
}

export function toFlagColor(value: string): FlagColor | null {
  const normalized = value.trim().toLowerCase();
  if (normalized === '') return null;
  if (!(FLAG_COLORS as readonly string[]).includes(normalized)) {
    throw new YnabCliError(`Invalid flag color "${value}". Use one of: ${FLAG_COLORS.join(', ')}.`, 400);
  }
  return normalized as FlagColor;
}

/**
 * Validate the inputs that need no lookup (date, amount, flag color, payee vs payee name).
 * Call this before any request so bad input fails without touching the API.
 */
export function checkSharedWriteInput(o: SharedWriteInput): void {
  if (o.date !== undefined) parseDate(o.date);
  if (o.amount !== undefined) toMilliunits(o.amount);
  if (o.flagColor !== undefined) toFlagColor(o.flagColor);
  if (o.account !== undefined && o.account.trim() === '') {
    throw new YnabCliError('Account cannot be empty.', 400);
  }
  if (o.payee !== undefined && o.payee.trim() !== '' && o.payeeName !== undefined) {
    throw new YnabCliError('Pass a payee or a payee name, not both.', 400, {
      hint: 'A payee (ID or exact name) must already exist; a payee name is matched by YNAB or created.',
    });
  }
  if (o.payeeName !== undefined && o.payeeName.trim() === '') {
    throw new YnabCliError('Payee name cannot be empty.', 400, { hint: 'To remove the payee, pass an empty payee.' });
  }
}

/**
 * Turn the shared inputs into save-body fields: names resolved to IDs, the amount in
 * milliunits, the date checked, "" turned into null. Validates everything before the first
 * lookup.
 */
export async function buildSharedWriteFields(o: SharedWriteInput): Promise<SharedWriteFields> {
  checkSharedWriteInput(o);
  const fields: SharedWriteFields = {};
  if (o.account !== undefined) fields.account_id = await resolveAccountId(o.account, o.budget);
  if (o.date !== undefined) fields.date = parseDate(o.date);
  if (o.amount !== undefined) fields.amount = toMilliunits(o.amount);
  if (o.payee !== undefined) {
    fields.payee_id = o.payee.trim() === '' ? null : await resolvePayeeId(o.payee, o.budget);
  }
  if (o.payeeName !== undefined) {
    // YNAB uses payee_name only when payee_id is null; without it an update keeps the old payee
    fields.payee_id = null;
    fields.payee_name = o.payeeName.trim();
  }
  if (o.category !== undefined) {
    fields.category_id = o.category.trim() === '' ? null : await resolveCategoryId(o.category, o.budget);
  }
  if (o.memo !== undefined) fields.memo = o.memo === '' ? null : o.memo;
  if (o.flagColor !== undefined) fields.flag_color = toFlagColor(o.flagColor);
  return fields;
}
