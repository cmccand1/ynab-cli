/**
 * Wording for the options and parameters that many commands share. The CLI flags
 * (src/lib/options.ts) and the MCP tool parameters (src/mcp/params.ts) both read from here,
 * so the same input is described the same way everywhere.
 */
export const HELP = {
  budget:
    'Budget ID or name (default: the budget set with "ynab budgets set-default", then YNAB_BUDGET_ID)',
  fields: 'Comma-separated fields to keep in each result, for example id,date,amount',
  limit: 'Return at most this many results, applied after filtering (the output does not say whether more exist)',
  /** Appended to the limit help of a list that also takes a delta */
  limitNotInDelta: 'Not with --last-knowledge',
  lastKnowledge:
    'Delta request: return only what changed since this server_knowledge value (0 returns everything). The result is then an object holding the rows and the new server_knowledge. A delta includes deleted rows (deleted: true), which plain lists leave out',
  dryRun:
    'Return the API requests that would be sent (exact bodies, amounts in milliunits) and write nothing',
  active:
    'Leave out deleted rows, closed accounts, and hidden categories and payees. In a delta request this also leaves out the deletions and closures the delta reports',

  account: 'Account ID or exact name',
  category: 'Category ID or exact name',
  categoryGroup: 'Category group ID or exact name',
  payee: 'Payee ID or exact name',
  transactionId: 'Transaction ID',
  scheduledId: 'Scheduled transaction ID',

  date: 'Date as YYYY-MM-DD',
  month: 'Budget month as YYYY-MM, or "current" (the month it is in UTC, as YNAB counts it)',
  amount: 'Amount in currency units, negative for an outflow (for example -21.40)',
  memo: 'Memo text',
  cleared: 'Cleared status: cleared, uncleared or reconciled',
  approved: 'Mark as approved; pass false to mark as unapproved',
  flagColor: 'Flag color: red, orange, yellow, green, blue or purple',
  payeeName: 'Payee by name: YNAB uses the existing payee with this name or creates one',

  filterAccount: 'Only transactions in this account (ID or exact name)',
  filterCategory: 'Only transactions in this category (ID or exact name)',
  filterPayee: 'Only transactions with this payee (ID or exact name)',
  filterMonth: 'Only transactions in this budget month (YYYY-MM, or "current": the month it is in UTC)',
  since: 'Only transactions on or after this date (YYYY-MM-DD)',
  until: 'Only transactions on or before this date (YYYY-MM-DD)',
  type: 'Only uncategorized or only unapproved transactions',
  filterApproved: 'Only approved transactions; pass false for only unapproved',
  filterCleared: 'Only these cleared statuses, comma-separated: cleared, uncleared, reconciled',
  minAmount:
    'Only amounts at or above this, in currency units. Amounts are signed and outflows are negative, so --min-amount 0 keeps only inflows',
  maxAmount:
    'Only amounts at or below this, in currency units. Amounts are signed, so --max-amount -100 keeps outflows of 100 or more',
} as const;

/** Appended to the help of an option whose value can be cleared. */
export const CLEAR_WITH_EMPTY = 'pass "" to clear it';
