import { client, type TransactionListParams } from '../api-client.js';
import { monthRange, parseDate, parseMonth } from '../dates.js';
import { YnabCliError } from '../errors.js';
import { shapeList, validateListOptions, type ListOutputOptions } from '../list.js';
import { resolveAccountId, resolveCategoryId, resolvePayeeId } from '../resolve.js';
import {
  amountToMilliunits,
  applyTransactionFilters,
  parseApprovedFilter,
  parseStatusFilter,
  parseTypeFilter,
} from '../utils.js';

/**
 * The filters shared by every command and MCP tool that lists or aggregates transactions
 * (`transactions list|search|summary`, `<resource> transactions`). Field names match the
 * CLI flags (camelCased) and the MCP parameters.
 */
export interface TransactionFilters {
  budget?: string;
  account?: string;
  category?: string;
  payee?: string;
  month?: string;
  since?: string;
  until?: string;
  type?: string;
  approved?: boolean | string;
  /** Comma-separated cleared statuses */
  cleared?: string;
  /** Deprecated spelling of `cleared` */
  status?: string;
  minAmount?: number;
  maxAmount?: number;
  /** Text search: memo contains (case-insensitive) */
  memo?: string;
  /** Text search: payee name contains (case-insensitive) */
  payeeName?: string;
  /** Exact amount in currency units */
  amount?: number;
  lastKnowledge?: number;
}

export type TransactionListOptions = TransactionFilters & ListOutputOptions;

/** The fields the filters read; both TransactionDetail and HybridTransaction have them. */
export interface TransactionRow {
  id: string;
  date: string;
  amount: number;
  approved: boolean;
  cleared: string;
  deleted: boolean;
  account_id: string;
  payee_id?: string | null;
  payee_name?: string | null;
  category_id?: string | null;
  memo?: string | null;
}

/**
 * Fetch the transactions that match the filters.
 *
 * YNAB can scope a request by one of category, payee, account or month. When several are
 * given, the request is scoped by the first of those (in that order) and the rest are
 * applied to the rows it returns, so every filter given always narrows the result.
 * since/until/type go to the API; the other filters are applied here.
 */
export async function fetchTransactions(
  filters: TransactionFilters
): Promise<{ transactions: TransactionRow[]; server_knowledge: number | undefined }> {
  const budget = filters.budget;
  // Validate everything before the first request
  let since = filters.since !== undefined ? parseDate(filters.since) : undefined;
  let until = filters.until !== undefined ? parseDate(filters.until) : undefined;
  const month = filters.month !== undefined ? parseMonth(filters.month) : undefined;
  if (since && until && since > until) {
    throw new YnabCliError(`The since date ${since} is after the until date ${until}, so nothing can match.`, 400);
  }
  if (month !== undefined) {
    // The same contradiction, given as a month and a date outside it
    const range = monthRange(month);
    const name = range.since.slice(0, 7);
    if (since && since > range.until) {
      throw new YnabCliError(`The since date ${since} is after the month ${name} ends, so nothing can match.`, 400);
    }
    if (until && until < range.since) {
      throw new YnabCliError(`The until date ${until} is before the month ${name} starts, so nothing can match.`, 400);
    }
  }

  const cleared = filters.cleared ?? filters.status;
  if (cleared !== undefined) parseStatusFilter(cleared);
  const approved = filters.approved !== undefined ? parseApprovedFilter(filters.approved) : undefined;
  if (parseTypeFilter(filters.type) === 'unapproved' && approved === true) {
    throw new YnabCliError('The type "unapproved" and the approved filter "true" exclude each other, so nothing can match.', 400, {
      hint: 'Pass one of them: --type unapproved (the same as --approved false), or --approved true.',
    });
  }
  if (filters.minAmount !== undefined && filters.maxAmount !== undefined && filters.minAmount > filters.maxAmount) {
    throw new YnabCliError(
      `The minimum amount ${filters.minAmount} is above the maximum ${filters.maxAmount}, so nothing can match.`,
      400,
      { hint: 'Amounts are signed: outflows are negative. Spending between 50 and 100 is a minimum of -100 and a maximum of -50.' }
    );
  }

  const [categoryId, payeeId, accountId] = await Promise.all([
    filters.category !== undefined ? resolveCategoryId(filters.category, budget) : undefined,
    filters.payee !== undefined ? resolvePayeeId(filters.payee, budget) : undefined,
    filters.account !== undefined ? resolveAccountId(filters.account, budget) : undefined,
  ]);

  const scopedByMonth = month !== undefined && !categoryId && !payeeId && !accountId;
  if (month !== undefined && !scopedByMonth) {
    // Another scope takes the request, so narrow to the month by date instead
    const range = monthRange(month);
    since = since && since > range.since ? since : range.since;
    until = until && until < range.until ? until : range.until;
  }

  const params: TransactionListParams = {
    budgetId: budget,
    sinceDate: since,
    untilDate: until,
    type: filters.type,
    lastKnowledgeOfServer: filters.lastKnowledge,
  };

  let result: { transactions: TransactionRow[]; server_knowledge: number | undefined };
  if (categoryId) result = await client.getTransactionsByCategory(categoryId, params);
  else if (payeeId) result = await client.getTransactionsByPayee(payeeId, params);
  else if (accountId) result = await client.getTransactionsByAccount(accountId, params);
  else if (scopedByMonth) result = await client.getTransactionsByMonth(month, params);
  else result = await client.getTransactions(params);

  let transactions: TransactionRow[] = result?.transactions ?? [];

  // Scopes the request did not cover
  if (categoryId && payeeId) transactions = transactions.filter((t) => t.payee_id === payeeId);
  if ((categoryId || payeeId) && accountId) transactions = transactions.filter((t) => t.account_id === accountId);

  transactions = applyTransactionFilters(transactions, {
    since,
    until,
    approved: filters.approved,
    cleared,
    minAmount: filters.minAmount,
    maxAmount: filters.maxAmount,
  });

  if (filters.memo !== undefined) {
    const term = filters.memo.toLowerCase();
    transactions = transactions.filter((t) => t.memo?.toLowerCase().includes(term));
  }
  if (filters.payeeName !== undefined) {
    const term = filters.payeeName.toLowerCase();
    transactions = transactions.filter((t) => t.payee_name?.toLowerCase().includes(term));
  }
  if (filters.amount !== undefined) {
    const milliunits = amountToMilliunits(filters.amount);
    transactions = transactions.filter((t) => t.amount === milliunits);
  }

  return { transactions, server_knowledge: result?.server_knowledge };
}

/**
 * List transactions: a bare array, or `{ transactions, server_knowledge }` with
 * --last-knowledge. Used by `transactions list` and by the `transactions` subcommand of
 * accounts, categories, payees and months (which fix one scope).
 */
export async function listTransactions(options: TransactionListOptions) {
  validateListOptions(options);
  const result = await fetchTransactions(options);
  return shapeList('transactions', result.transactions, result.server_knowledge, options);
}
