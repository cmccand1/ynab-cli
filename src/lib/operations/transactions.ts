import type {
  ExistingTransaction,
  NewTransaction,
  PatchTransactionsWrapper,
  PostTransactionsWrapper,
  PutTransactionWrapper,
  TransactionClearedStatus,
} from 'ynab';
import { client } from '../api-client.js';
import { requireConfirmation } from '../command-utils.js';
import { addDays, parseDate, todayDate } from '../dates.js';
import { dryRunResult, planRequest } from '../dry-run.js';
import { describeError, YnabCliError } from '../errors.js';
import { assertNoImportIdsOnLinkedAccounts } from '../import-guard.js';
import { shapeItem, validateListOptions } from '../list.js';
import {
  CLEARED_STATUSES,
  findTransferCandidates,
  summarizeTransactions as buildSummary,
} from '../utils.js';
import { checkSplitTotal, validateBatchCreates, validateBatchUpdates, validateSplits } from './transaction-json.js';
import {
  fetchTransactions,
  listTransactions,
  type TransactionFilters,
  type TransactionListOptions,
} from './transaction-list.js';
import {
  buildSharedWriteFields,
  checkSharedWriteInput,
  toMilliunits,
  type SharedWriteInput,
} from './write-fields.js';

export { listTransactions };

const IMPORT_ID_MAX_LENGTH = 36;
/** Transactions per PATCH when approving in bulk */
export const APPROVE_CHUNK_SIZE = 500;
export const DEFAULT_TRANSFER_DAYS = 3;
/** Ten years: far more than a transfer takes, and small enough that the window stays a real date range */
export const MAX_TRANSFER_DAYS = 3650;

function requireTransactionId(id: string): string {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new YnabCliError('Transaction ID cannot be empty.', 400, {
      hint: 'Run "ynab transactions list --fields id,date,amount,payee_name" for IDs.',
    });
  }
  return id.trim();
}

/** The path of one transaction under the budget, encoded as the API client encodes it. */
const transactionPath = (id: string): string => `/transactions/${encodeURIComponent(id)}`;

export async function viewTransaction(o: { id: string; budget?: string; fields?: string }) {
  const id = requireTransactionId(o.id);
  validateListOptions({ fields: o.fields });
  return shapeItem(await client.getTransaction(id, o.budget), o.fields);
}

/** The inputs create and update share, named as the CLI flags. */
export interface TransactionWriteInput extends SharedWriteInput {
  /** One of CLEARED_STATUSES */
  cleared?: string;
  approved?: boolean;
  dryRun?: boolean;
}

function toCleared(value: string): TransactionClearedStatus {
  const normalized = String(value).trim().toLowerCase();
  if (!(CLEARED_STATUSES as readonly string[]).includes(normalized)) {
    throw new YnabCliError(
      `Invalid cleared status "${value}". Use one of: ${CLEARED_STATUSES.join(', ')}.`,
      400
    );
  }
  return normalized as TransactionClearedStatus;
}

function statusFields(o: TransactionWriteInput): { cleared?: TransactionClearedStatus; approved?: boolean } {
  const fields: { cleared?: TransactionClearedStatus; approved?: boolean } = {};
  if (o.cleared !== undefined) fields.cleared = toCleared(o.cleared);
  if (o.approved !== undefined) {
    if (typeof o.approved !== 'boolean') {
      throw new YnabCliError('Approved must be true or false.', 400);
    }
    fields.approved = o.approved;
  }
  return fields;
}

export interface TransactionCreateOptions extends TransactionWriteInput {
  account: string;
  amount: number;
  importId?: string;
  allowLinkedImportId?: boolean;
  /** Parsed JSON: the lines of a split, as for `transactions split` (see validateSplits) */
  splits?: unknown;
}

export async function createTransaction(o: TransactionCreateOptions) {
  if (o.account === undefined) {
    throw new YnabCliError('An account is required.', 400, {
      hint: 'Pass the account ID or name. "ynab accounts list --fields id,name" shows the accounts.',
    });
  }
  if (o.amount === undefined) {
    throw new YnabCliError('An amount is required.', 400, {
      hint: 'Pass the amount in currency units, negative for an outflow, for example -12.50.',
    });
  }
  const input = { ...o, date: o.date ?? todayDate() };
  checkSharedWriteInput(input);
  const status = statusFields(o);
  const subtransactions = o.splits === undefined ? undefined : validateSplits(o.splits);
  if (subtransactions) {
    if (o.category !== undefined) {
      throw new YnabCliError('A split transaction has no category of its own: pass --category or --splits, not both.', 400, {
        hint: 'Put a category_id on each line of --splits instead.',
      });
    }
    checkSplitTotal(subtransactions, toMilliunits(o.amount), 'the transaction amount');
  }
  if (o.importId !== undefined && (o.importId === '' || o.importId.length > IMPORT_ID_MAX_LENGTH)) {
    throw new YnabCliError(
      `The import ID must be 1 to ${IMPORT_ID_MAX_LENGTH} characters (got ${o.importId.length}).`,
      400
    );
  }

  const transaction: NewTransaction = {
    ...(await buildSharedWriteFields(input)),
    ...status,
    ...(o.importId !== undefined ? { import_id: o.importId } : {}),
  };
  if (subtransactions) {
    transaction.category_id = null;
    transaction.subtransactions = subtransactions;
  }
  if (!o.allowLinkedImportId) await assertNoImportIdsOnLinkedAccounts([transaction], o.budget);

  const body: PostTransactionsWrapper = { transaction };
  if (o.dryRun) {
    return dryRunResult([await planRequest('POST', '/transactions', body, o.budget)]);
  }
  return client.createTransaction(body, o.budget);
}

export interface TransactionUpdateOptions extends TransactionWriteInput {
  id: string;
}

const UPDATE_INPUTS = [
  'account',
  'date',
  'amount',
  'payee',
  'payeeName',
  'category',
  'memo',
  'cleared',
  'approved',
  'flagColor',
] as const;

export async function updateTransaction(o: TransactionUpdateOptions) {
  const id = requireTransactionId(o.id);
  if (!UPDATE_INPUTS.some((key) => o[key] !== undefined)) {
    throw new YnabCliError('Nothing to update.', 400, {
      hint:
        'Pass at least one of --account, --date, --amount, --payee, --payee-name, --category, --memo, ' +
        '--cleared, --approved, --flag-color. Example: ynab transactions update <id> --memo "Lunch" --approved',
    });
  }
  checkSharedWriteInput(o);
  const status = statusFields(o);

  const transaction: ExistingTransaction = { ...(await buildSharedWriteFields(o)), ...status };

  const body: PutTransactionWrapper = { transaction };
  if (o.dryRun) {
    return dryRunResult([await planRequest('PUT', transactionPath(id), body, o.budget)]);
  }
  return client.updateTransaction(id, body, o.budget);
}

export interface TransactionDeleteOptions {
  id: string;
  yes?: boolean;
  budget?: string;
  dryRun?: boolean;
}

export async function deleteTransaction(o: TransactionDeleteOptions) {
  if (!o.dryRun) requireConfirmation('transaction', o.yes, 'ynab transactions delete <id> --yes');
  const id = requireTransactionId(o.id);
  if (o.dryRun) {
    return dryRunResult([await planRequest('DELETE', transactionPath(id), undefined, o.budget)]);
  }
  return client.deleteTransaction(id, o.budget);
}

/**
 * `transactions import` exists to say this. YNAB retired the import request: the SDK documents
 * that "no import is performed and the response will always contain an empty list", and an
 * empty answer would read as "nothing to import". So no request is sent.
 */
export function refuseImport(): never {
  throw new YnabCliError(
    'YNAB no longer imports transactions on request: linked accounts import on their own, so there is nothing to trigger.',
    501,
    {
      hint:
        'To see what the bank feeds brought in, list recent transactions: ' +
        'ynab transactions list --since 2026-03-01 --type unapproved',
    }
  );
}

export interface TransactionSplitOptions {
  id: string;
  /** Parsed JSON: the lines of the split (see validateSplits) */
  splits: unknown;
  force?: boolean;
  budget?: string;
  dryRun?: boolean;
}

export async function splitTransaction(o: TransactionSplitOptions) {
  const id = requireTransactionId(o.id);
  const subtransactions = validateSplits(o.splits);

  const existing = await client.getTransaction(id, o.budget);
  if (existing.deleted) {
    throw new YnabCliError(`Transaction ${id} has been deleted, so it cannot be split.`, 409);
  }
  checkSplitTotal(subtransactions, existing.amount, 'the transaction amount');

  const currentLines = (existing.subtransactions ?? []).filter((line) => !line.deleted);
  if (currentLines.length === 0) {
    const body: PutTransactionWrapper = { transaction: { category_id: null, subtransactions } };
    if (o.dryRun) {
      return dryRunResult([await planRequest('PUT', transactionPath(id), body, o.budget)]);
    }
    return client.updateTransaction(id, body, o.budget);
  }

  if (!o.force) {
    throw new YnabCliError(
      `Transaction ${id} is already split into ${currentLines.length} lines, and YNAB cannot change the lines of an existing split.`,
      409,
      {
        hint:
          'Pass --force to replace it: a copy with the new lines is created, then this transaction is ' +
          'deleted. The copy has a new ID and no import ID. Add --dry-run to preview both requests.',
      }
    );
  }

  // Create the replacement before deleting the original, so a failure part-way loses nothing
  const createBody: PostTransactionsWrapper = {
    transaction: {
      account_id: existing.account_id,
      date: existing.date,
      amount: existing.amount,
      payee_id: existing.payee_id,
      payee_name: existing.payee_name,
      category_id: null,
      memo: existing.memo,
      cleared: existing.cleared,
      approved: existing.approved,
      flag_color: existing.flag_color,
      subtransactions,
    },
  };
  if (o.dryRun) {
    return dryRunResult(
      [
        await planRequest('POST', '/transactions', createBody, o.budget),
        await planRequest('DELETE', transactionPath(id), undefined, o.budget),
      ],
      { replaced_transaction_id: id }
    );
  }

  const replacement = await client.createTransaction(createBody, o.budget);
  if (!replacement) {
    throw new YnabCliError(
      `YNAB accepted the replacement for transaction ${id} but returned no transaction, so the original was not deleted.`,
      502,
      {
        hint:
          'Do not run the split again before checking for a copy with the same date and amount: ' +
          `ynab transactions list --account ${existing.account_id} --since ${existing.date} --until ${existing.date}`,
      }
    );
  }
  try {
    await client.deleteTransaction(id, o.budget);
  } catch (error) {
    throw new YnabCliError(
      `The replacement transaction ${replacement.id} was created, but deleting the original ${id} failed: ` +
        describeError(error).detail,
      502,
      {
        hint:
          'Both transactions now exist, so the amount is counted twice. Do not run the split again; ' +
          `delete the original with: ynab transactions delete ${id} --yes`,
      }
    );
  }
  return { ...replacement, replaced_transaction_id: id };
}

export interface TransactionBatchOptions {
  /** Parsed JSON: an array of items under YNAB's field names (see transaction-json.ts) */
  transactions: unknown;
  budget?: string;
  dryRun?: boolean;
}

export async function batchUpdateTransactions(o: TransactionBatchOptions) {
  const transactions = validateBatchUpdates(o.transactions);
  const body: PatchTransactionsWrapper = { transactions };

  if (o.dryRun) {
    // Items addressed by import_id have no ID until YNAB answers
    const ids = transactions.map((t) => t.id).filter((id): id is string => typeof id === 'string');
    return dryRunResult([await planRequest('PATCH', '/transactions', body, o.budget)], {
      updated: transactions.length,
      ...(ids.length === transactions.length ? { transaction_ids: ids } : {}),
    });
  }

  const result = await client.updateTransactions(body, o.budget);
  return {
    updated: result.transaction_ids.length,
    transaction_ids: result.transaction_ids,
    server_knowledge: result.server_knowledge,
  };
}

export async function batchCreateTransactions(o: TransactionBatchOptions & { allowLinkedImportId?: boolean }) {
  const transactions = validateBatchCreates(o.transactions);
  if (!o.allowLinkedImportId) await assertNoImportIdsOnLinkedAccounts(transactions, o.budget);
  const body: PostTransactionsWrapper = { transactions };

  if (o.dryRun) {
    return dryRunResult([await planRequest('POST', '/transactions', body, o.budget)], {
      created: transactions.length,
    });
  }

  const result = await client.createTransactions(body, o.budget);
  return {
    created: result.transaction_ids.length,
    transaction_ids: result.transaction_ids,
    duplicate_import_ids: result.duplicate_import_ids,
    server_knowledge: result.server_knowledge,
  };
}

const APPROVE_FILTERS = [
  'account',
  'category',
  'payee',
  'month',
  'since',
  'until',
  'cleared',
  'status',
  'minAmount',
  'maxAmount',
] as const;

export interface TransactionApproveOptions extends Pick<TransactionFilters, (typeof APPROVE_FILTERS)[number]> {
  ids?: string[];
  all?: boolean;
  budget?: string;
  dryRun?: boolean;
}

const APPROVE_FORMS =
  'Pass transaction IDs (ynab transactions approve <id> <id>), or filters ' +
  '(ynab transactions approve --account Checking --until 2026-09-30), or --all for every ' +
  'unapproved transaction. Add --dry-run to preview.';

/** The IDs to approve: the ones given, or the unapproved transactions matching the filters. */
async function selectForApproval(o: TransactionApproveOptions): Promise<string[]> {
  const given = o.ids ?? [];
  const filters = APPROVE_FILTERS.filter((key) => o[key] !== undefined);

  if (given.length > 0) {
    if (filters.length > 0 || o.all) {
      throw new YnabCliError(
        'Transaction IDs cannot be combined with filters or with approving everything.',
        400,
        { hint: APPROVE_FORMS }
      );
    }
    return [...new Set(given.map(requireTransactionId))];
  }
  if (filters.length === 0 && !o.all) {
    throw new YnabCliError('Nothing was selected to approve.', 400, { hint: APPROVE_FORMS });
  }

  const { transactions } = await fetchTransactions({
    budget: o.budget,
    account: o.account,
    category: o.category,
    payee: o.payee,
    month: o.month,
    since: o.since,
    until: o.until,
    cleared: o.cleared,
    status: o.status,
    minAmount: o.minAmount,
    maxAmount: o.maxAmount,
    type: 'unapproved',
  });
  // Scoped by category or payee, YNAB returns one row per split line: approve the parent once
  const rows = transactions as ((typeof transactions)[number] & { parent_transaction_id?: string | null })[];
  return [...new Set(rows.filter((t) => !t.deleted && !t.approved).map((t) => t.parent_transaction_id ?? t.id))];
}

export async function approveTransactions(o: TransactionApproveOptions) {
  const ids = await selectForApproval(o);
  const bodies: PatchTransactionsWrapper[] = [];
  for (let start = 0; start < ids.length; start += APPROVE_CHUNK_SIZE) {
    bodies.push({
      transactions: ids.slice(start, start + APPROVE_CHUNK_SIZE).map((id) => ({ id, approved: true })),
    });
  }

  if (o.dryRun) {
    const requests = [];
    for (const body of bodies) requests.push(await planRequest('PATCH', '/transactions', body, o.budget));
    return dryRunResult(requests, { approved: ids.length, transaction_ids: ids });
  }
  // Nothing to send, so no server_knowledge to report; the key stays so the shape does not change
  if (bodies.length === 0) return { approved: 0, transaction_ids: [], server_knowledge: null };

  const applied: string[] = [];
  let serverKnowledge: number | undefined;
  for (const body of bodies) {
    try {
      const result = await client.updateTransactions(body, o.budget);
      applied.push(...result.transaction_ids);
      serverKnowledge = result.server_knowledge;
    } catch (error) {
      if (applied.length === 0) throw error;
      // The failure keeps its own status, so a rate limit still exits as one
      const cause = describeError(error);
      throw new YnabCliError(
        `Approved the first ${applied.length} of ${ids.length} transactions (the last one was ` +
          `${applied[applied.length - 1]}), then a request failed: ${cause.detail}`,
        cause.statusCode,
        {
          hint:
            'Running the same command again is safe: approving an approved transaction changes nothing.' +
            (cause.hint ? ` ${cause.hint}` : ''),
        }
      );
    }
  }
  return { approved: applied.length, transaction_ids: applied, server_knowledge: serverKnowledge };
}

export async function searchTransactions(o: TransactionListOptions) {
  for (const [value, what] of [
    [o.memo, 'memo'],
    [o.payeeName, 'payee name'],
  ] as const) {
    if (value !== undefined && value.trim() === '') {
      throw new YnabCliError(`The ${what} to search for cannot be empty.`, 400);
    }
  }
  if (o.memo === undefined && o.payeeName === undefined && o.amount === undefined) {
    throw new YnabCliError('A search needs a memo, a payee name or an amount to look for.', 400, {
      hint:
        'Pass at least one of --memo, --payee-name, --amount. Example: ynab transactions search --memo coffee ' +
        '--since 2026-01-01. To filter without a search text, use "ynab transactions list".',
    });
  }
  if (o.amount !== undefined) toMilliunits(o.amount);
  return listTransactions(o);
}

export type TransactionSummaryOptions = Omit<TransactionFilters, 'memo' | 'payeeName' | 'amount' | 'lastKnowledge'> & {
  top?: number;
};

export async function summarizeTransactions(o: TransactionSummaryOptions): Promise<ReturnType<typeof buildSummary>> {
  if (o.top !== undefined && (!Number.isInteger(o.top) || o.top < 1)) {
    throw new YnabCliError(`Top must be a whole number of 1 or more (got ${o.top}).`, 400);
  }
  const { transactions } = await fetchTransactions(o);
  return buildSummary(
    transactions.filter((t) => !t.deleted),
    o.top !== undefined ? { top: o.top } : undefined
  );
}

export interface FindTransfersOptions {
  id: string;
  /** Largest date difference between the transaction and a candidate (default 3) */
  days?: number;
  since?: string;
  budget?: string;
}

export async function findTransfers(o: FindTransfersOptions) {
  const id = requireTransactionId(o.id);
  const days = o.days ?? DEFAULT_TRANSFER_DAYS;
  if (!Number.isInteger(days) || days < 0 || days > MAX_TRANSFER_DAYS) {
    throw new YnabCliError(`Days must be a whole number from 0 to ${MAX_TRANSFER_DAYS} (got ${days}).`, 400);
  }
  const since = o.since !== undefined ? parseDate(o.since) : undefined;

  const source = await client.getTransaction(id, o.budget);
  const earliest = addDays(source.date, -days);
  const latest = addDays(source.date, days);
  if (since !== undefined && since > latest) {
    throw new YnabCliError(
      `The since date ${since} is after ${latest}, the last day a candidate within ${days} days of this ` +
        `transaction (dated ${source.date}) could have.`,
      400
    );
  }

  // Nothing outside the window can be a candidate, so only the window is fetched
  const { transactions } = await fetchTransactions({
    budget: o.budget,
    since: since !== undefined && since > earliest ? since : earliest,
    until: latest,
  });
  const candidates = findTransferCandidates(
    source,
    transactions.filter((t) => !t.deleted && t.id !== source.id),
    { maxDays: days }
  );
  return { source, candidates };
}
