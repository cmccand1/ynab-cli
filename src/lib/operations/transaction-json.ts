import type { NewTransaction, SaveSubTransaction, SaveTransactionWithIdOrImportId } from 'ynab';
import { parseDate } from '../dates.js';
import { YnabCliError } from '../errors.js';
import { isId } from '../resolve.js';
import { CLEARED_STATUSES, FLAG_COLORS, milliunitsToAmount } from '../utils.js';
import { toMilliunits } from './write-fields.js';

/**
 * Validation of the JSON taken by `transactions create`, `split`, `batch-update` and
 * `batch-create` (the --splits and --transactions options, and the MCP parameters of the same names).
 *
 * Items use YNAB's field names and IDs. Amounts come in as currency units and leave as
 * milliunits. Nothing is coerced and nothing is dropped: a wrong type, a bad value or an
 * unknown field is a 400 that names the item and the field, before any request is sent.
 */

const IMPORT_ID_MAX_LENGTH = 36;

function invalid(detail: string, hint?: string): never {
  throw new YnabCliError(detail, 400, hint ? { hint } : {});
}

function show(value: unknown): string {
  if (value === undefined) return 'nothing';
  const text = JSON.stringify(value) ?? String(value);
  return text.length > 60 ? `${text.slice(0, 57)}...` : text;
}

type Reader = (value: unknown, where: string) => unknown;

const ID_LISTS = {
  account: 'ynab accounts list',
  category: 'ynab categories list',
  payee: 'ynab payees list',
} as const;

/** An account, category or payee ID. Names are for flags; inside JSON only IDs are taken. */
function entityId(kind: keyof typeof ID_LISTS, nullable: boolean): Reader {
  const article = kind === 'account' ? 'an' : 'a';
  return (value, where) => {
    if (value === null && nullable) return null;
    if (typeof value === 'string' && isId(value)) return value.trim();
    return invalid(
      `${where} must be ${article} ${kind} ID${nullable ? ' or null' : ''} (got ${show(value)}).`,
      `Names are not looked up inside JSON. Run "${ID_LISTS[kind]}" for IDs.`
    );
  };
}

const readTransactionId: Reader = (value, where) => {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return invalid(`${where} must be a transaction ID (got ${show(value)}).`);
};

const readImportId: Reader = (value, where) => {
  if (typeof value === 'string' && value !== '' && value.length <= IMPORT_ID_MAX_LENGTH) return value;
  return invalid(`${where} must be a string of 1 to ${IMPORT_ID_MAX_LENGTH} characters (got ${show(value)}).`);
};

const readDate: Reader = (value, where) => {
  if (typeof value !== 'string') {
    return invalid(`${where} must be a date as YYYY-MM-DD (got ${show(value)}).`);
  }
  try {
    return parseDate(value);
  } catch (error) {
    return invalid(`${where}: ${error instanceof Error ? error.message : String(error)}`);
  }
};

const readPayeeName: Reader = (value, where) => {
  if (typeof value === 'string' && value.trim() !== '') return value.trim();
  return invalid(
    `${where} must be a non-empty string (got ${show(value)}).`,
    'To remove the payee, pass "payee_id": null instead.'
  );
};

const readMemo: Reader = (value, where) => {
  if (value === null || value === '') return null;
  if (typeof value === 'string') return value;
  return invalid(`${where} must be a string, or null to clear it (got ${show(value)}).`);
};

const readCleared: Reader = (value, where) => {
  if (typeof value === 'string' && (CLEARED_STATUSES as readonly string[]).includes(value)) return value;
  return invalid(`${where} must be one of: ${CLEARED_STATUSES.join(', ')} (got ${show(value)}).`);
};

const readApproved: Reader = (value, where) => {
  if (typeof value === 'boolean') return value;
  return invalid(`${where} must be true or false (got ${show(value)}).`);
};

const readFlagColor: Reader = (value, where) => {
  if (value === null || value === '') return null;
  if (typeof value === 'string' && (FLAG_COLORS as readonly string[]).includes(value)) return value;
  return invalid(`${where} must be one of: ${FLAG_COLORS.join(', ')}, or null to clear it (got ${show(value)}).`);
};

const READERS: Record<string, Reader> = {
  id: readTransactionId,
  import_id: readImportId,
  account_id: entityId('account', false),
  date: readDate,
  amount: (value, where) => toMilliunits(value, where),
  payee_id: entityId('payee', true),
  payee_name: readPayeeName,
  category_id: entityId('category', true),
  memo: readMemo,
  cleared: readCleared,
  approved: readApproved,
  flag_color: readFlagColor,
};

const LINE_FIELDS = ['payee_id', 'payee_name', 'category_id', 'memo'] as const;
const SPLIT_FIELDS = ['amount', ...LINE_FIELDS] as const;
const WRITE_FIELDS = ['account_id', 'date', 'amount', ...LINE_FIELDS, 'cleared', 'approved', 'flag_color'] as const;
const UPDATE_FIELDS = ['id', 'import_id', ...WRITE_FIELDS] as const;
const CREATE_FIELDS = [...WRITE_FIELDS, 'import_id'] as const;

const SPLIT_EXAMPLE =
  'ynab transactions split <id> --splits \'[{"amount": -30, "category_id": "<category-id>"}, {"amount": -12.50, "category_id": "<category-id>"}]\'';

function asItems(data: unknown, name: string, example: string): Record<string, unknown>[] {
  if (!Array.isArray(data)) {
    const got = data === null ? 'null' : typeof data === 'object' ? 'an object' : show(data);
    return invalid(`${name} must be an array of objects (got ${got}).`, `Example: ${example}`);
  }
  data.forEach((item, index) => {
    if (typeof item !== 'object' || item === null || Array.isArray(item)) {
      invalid(`${name}[${index}] must be an object (got ${show(item)}).`, `Example: ${example}`);
    }
  });
  return data as Record<string, unknown>[];
}

function unknownField(
  where: string,
  key: string,
  allowed: readonly string[],
  hints: Record<string, string>,
  alsoAllowed: readonly string[]
): never {
  if (Object.hasOwn(hints, key)) invalid(`${where} has "${key}", which cannot be set here.`, hints[key]);
  // accountId, account, flagColor: the flag or parameter spelling of an API field
  const snake = key.replace(/([A-Z])/g, '_$1').toLowerCase();
  const listed = [...allowed, ...alsoAllowed];
  const meant = [snake, `${snake}_id`].find((candidate) => candidate !== key && listed.includes(candidate));
  return invalid(
    `${where} has an unknown field "${key}".`,
    `${meant ? `Did you mean "${meant}"? ` : ''}Allowed fields: ${listed.join(', ')}.`
  );
}

/**
 * Check every field of one item; returns the fields present, validated and normalized.
 * `alsoAllowed` names fields the caller has already taken out of the item and reads itself:
 * they belong in the list an error shows.
 */
function readFields(
  item: Record<string, unknown>,
  where: string,
  allowed: readonly string[],
  hints: Record<string, string> = {},
  alsoAllowed: readonly string[] = []
): Record<string, unknown> {
  for (const key of Object.keys(item)) {
    if (!allowed.includes(key)) unknownField(where, key, allowed, hints, alsoAllowed);
  }
  const fields: Record<string, unknown> = {};
  for (const key of allowed) {
    if (item[key] !== undefined) fields[key] = READERS[key](item[key], `${where}.${key}`);
  }
  if (typeof fields.payee_id === 'string' && fields.payee_name !== undefined) {
    invalid(
      `${where} has both "payee_id" and "payee_name". Pass one of them.`,
      'payee_id is an existing payee; payee_name is matched by YNAB or created.'
    );
  }
  return fields;
}

function requireFields(fields: Record<string, unknown>, where: string, required: readonly string[]): void {
  const missing = required.filter((key) => fields[key] === undefined);
  if (missing.length > 0) {
    invalid(`${where} is missing ${missing.map((key) => `"${key}"`).join(', ')}.`);
  }
}

/** The lines of a split: at least two, each with an amount. `name` is how errors refer to the array. */
export function validateSplits(data: unknown, name = 'splits'): SaveSubTransaction[] {
  const items = asItems(data, name, '[{"amount": -30, "category_id": "<category-id>"}, {"amount": -12.50}]');
  if (items.length < 2) {
    invalid(`A split needs at least two lines (got ${items.length} in ${name}).`, `Example: ${SPLIT_EXAMPLE}`);
  }
  return items.map((item, index) => {
    const where = `${name}[${index}]`;
    const fields = readFields(item, where, SPLIT_FIELDS);
    requireFields(fields, where, ['amount']);
    return fields as unknown as SaveSubTransaction;
  });
}

/** The lines of a split must add up to the transaction amount (all in milliunits). */
export function checkSplitTotal(lines: SaveSubTransaction[], amount: number, what: string): void {
  const total = lines.reduce((sum, line) => sum + line.amount, 0);
  if (total === amount) return;
  const wanted = milliunitsToAmount(amount);
  invalid(
    `The split lines add up to ${milliunitsToAmount(total)}, but ${what} is ${wanted}.`,
    total === -amount
      ? `The signs are reversed: the lines must add up to ${wanted} (outflows are negative).`
      : `Change the line amounts so they add up to ${wanted} (outflows are negative).`
  );
}

const NO_SPLITS_IN_BATCH = `Splits are made one transaction at a time: ${SPLIT_EXAMPLE}`;

/** Batch updates: each names a transaction by id or import_id and changes at least one field. */
export function validateBatchUpdates(data: unknown): SaveTransactionWithIdOrImportId[] {
  const example = '[{"id": "<transaction-id>", "approved": true}]';
  const items = asItems(data, 'transactions', example);
  if (items.length === 0) invalid('transactions is empty, so there is nothing to update.', `Example: ${example}`);

  return items.map((item, index) => {
    const where = `transactions[${index}]`;
    // null means "not given" for the two lookup keys
    const given = Object.fromEntries(
      Object.entries(item).filter(([key, value]) => !((key === 'id' || key === 'import_id') && value === null))
    );
    // YNAB uses payee_name only while payee_id is null; without it an update keeps the old payee
    if (given.payee_name !== undefined && given.payee_id === undefined) given.payee_id = null;
    const fields = readFields(given, where, UPDATE_FIELDS, { subtransactions: NO_SPLITS_IN_BATCH });
    if (fields.id === undefined && fields.import_id === undefined) {
      invalid(`${where} needs "id" or "import_id" to say which transaction to update.`);
    }
    if (fields.id !== undefined && fields.import_id !== undefined) {
      invalid(
        `${where} has both "id" and "import_id". Pass one of them.`,
        'YNAB looks the transaction up by one or the other, and an import ID cannot be changed.'
      );
    }
    if (!WRITE_FIELDS.some((key) => fields[key] !== undefined)) {
      invalid(
        `${where} changes nothing: it only says which transaction to update.`,
        `Add at least one of: ${WRITE_FIELDS.join(', ')}.`
      );
    }
    return fields as SaveTransactionWithIdOrImportId;
  });
}

/** Batch creates: each needs account_id, date and amount; `subtransactions` makes it a split. */
export function validateBatchCreates(data: unknown): NewTransaction[] {
  const example = '[{"account_id": "<account-id>", "date": "2026-03-01", "amount": -21.40, "payee_name": "Corner Cafe"}]';
  const items = asItems(data, 'transactions', example);
  if (items.length === 0) invalid('transactions is empty, so there is nothing to create.', `Example: ${example}`);

  return items.map((item, index) => {
    const where = `transactions[${index}]`;
    const { subtransactions: lines, ...given } = Object.fromEntries(
      Object.entries(item).filter(([key, value]) => !(key === 'import_id' && value === null))
    );
    const fields = readFields(
      given,
      where,
      CREATE_FIELDS,
      {
        id: 'YNAB assigns the ID of a new transaction. To change existing transactions use "ynab transactions batch-update".',
      },
      ['subtransactions']
    );
    requireFields(fields, where, ['account_id', 'date', 'amount']);
    if (lines === undefined) return fields as NewTransaction;

    const subtransactions = validateSplits(lines, `${where}.subtransactions`);
    if (fields.category_id !== undefined && fields.category_id !== null) {
      invalid(
        `${where} has a category_id and subtransactions: a split transaction has no category of its own.`,
        'Leave out category_id (or set it to null) and put a category_id on each subtransaction.'
      );
    }
    checkSplitTotal(subtransactions, fields.amount as number, `the amount of ${where}`);
    return { ...fields, category_id: null, subtransactions } as NewTransaction;
  });
}
