import { CLEAR_WITH_EMPTY, HELP } from '../option-help.js';

/**
 * Wording for the `ynab transactions` commands and their MCP tools. Both read it from here
 * so a command and its tool describe themselves, and each input, the same way. The text
 * names inputs in words rather than as flags wherever a flag and a parameter would differ.
 */

const UPDATE_FIELDS =
  'account_id, date, amount, payee_id, payee_name, category_id, memo, cleared, approved, flag_color';

export const TX_HELP = {
  group: 'List, search, summarize, create, update, split, approve and delete transactions',

  list:
    'List transactions, narrowed by any combination of the filters. Each row is a YNAB transaction; ' +
    'when filtered by category or payee, YNAB returns one row per split line instead (see each ' +
    'row\'s "type" and "parent_transaction_id")',
  view: 'Show one transaction, including the lines of a split (its subtransactions)',
  create:
    'Create one transaction. The amount is in currency units, negative for an outflow; YNAB refuses ' +
    'a date in the future (that is a scheduled transaction)',
  update:
    'Change one transaction: only the fields passed are sent. An empty string clears the memo, ' +
    'category, payee or flag color',
  delete: 'Delete one transaction. This cannot be undone',
  import:
    'Not supported by the YNAB API any more: always fails, because linked accounts import on their own ' +
    'and there is nothing to trigger',
  split:
    'Split one transaction into lines (subtransactions), each with its own amount and category. The ' +
    'line amounts must add up to the transaction amount; a transaction that is already split can ' +
    'only be replaced by a new one, which the force option allows',
  batchUpdate:
    'Update many transactions in one request. Each item names a transaction by id (or import_id) and ' +
    'carries only the fields to change, under YNAB\'s field names, with IDs rather than names and ' +
    'amounts in currency units. YNAB does not change the date, amount or category of a split transaction',
  batchCreate:
    'Create many transactions in one request. Each item uses YNAB\'s field names (account_id, date, ' +
    'amount, ...), with IDs rather than names and amounts in currency units',
  approve:
    'Approve unapproved transactions in bulk: the IDs given, those matching the filters, or every ' +
    'unapproved transaction in the budget',
  search:
    'Find transactions whose memo or payee name contains a text, or whose amount is exactly a value; ' +
    'the other filters narrow the search further. Without a date filter the whole history of the ' +
    'budget is searched',
  summary:
    'Summarize the matching transactions: count, net amount and date range, with breakdowns by payee, ' +
    'category, cleared status and approval. Outflows are negative; the payee and category breakdowns ' +
    'are sorted by size',
  findTransfers:
    'Find transactions that could be the other side of a transfer: the opposite amount, in another ' +
    'account, dated within the given number of days of this transaction. Each candidate says ' +
    'whether it is already part of a transfer',

  id: HELP.transactionId,

  createDate: `${HELP.date} (default: today). YNAB refuses future dates`,
  createPayee:
    'Payee ID or exact name. For a transfer, pass the transfer_payee_id of the other account',
  createApproved: `${HELP.approved} (default: unapproved)`,
  importId:
    'Your own unique ID for this transaction, at most 36 characters. YNAB refuses a second transaction ' +
    'with the same import ID on the same account, so a retry cannot create a duplicate. Refused on ' +
    'bank-linked accounts unless linked import IDs are allowed',
  allowLinkedImportId:
    "Allow an import ID on a bank-linked account. The feed's copy of the transaction will then be " +
    'added as a duplicate instead of merging',

  updateAccount: 'Move the transaction to this account (ID or exact name)',
  updatePayee: `Payee ID or exact name; ${CLEAR_WITH_EMPTY}. For a transfer, pass the transfer_payee_id of the other account`,
  updateCategory: `${HELP.category}; ${CLEAR_WITH_EMPTY}`,
  updateMemo: `${HELP.memo}; ${CLEAR_WITH_EMPTY}`,

  /** Completes "JSON array of ..." (CLI) and "Array of ..." (MCP) */
  splits:
    'at least two lines, each {"amount": -21.40, "category_id": "<category-id>", "memo": "..."}; ' +
    '"payee_id" and "payee_name" are also allowed. Amounts are in currency units and must add up to ' +
    'the transaction amount',
  createSplits:
    'split lines, which makes this a split transaction: at least two, each {"amount": -21.40, ' +
    '"category_id": "<category-id>", "memo": "..."}; "payee_id" and "payee_name" are also allowed. ' +
    'The amounts must add up to the transaction amount, and the transaction then has no category of ' +
    'its own. YNAB does not split transactions on tracking accounts or transfers between budget accounts',
  force:
    'Replace a transaction that is already split: a copy with the new lines is created, then the ' +
    'original is deleted. The copy has a new ID and no import ID',

  batchUpdateTransactions:
    `updates, each {"id": "<transaction-id>", ...} (or "import_id") with at least one of: ${UPDATE_FIELDS}. ` +
    'null clears payee_id, category_id, memo or flag_color',
  batchCreateTransactions:
    'new transactions, each {"account_id": "<account-id>", "date": "2026-03-01", "amount": -21.40, ...}; ' +
    'optional: payee_id, payee_name, category_id, memo, cleared, approved, flag_color, import_id, and ' +
    'subtransactions (split lines as for a split, adding up to the amount, with no category_id on the item)',
  batchAllowLinkedImportId:
    "Allow import_id on bank-linked accounts. The feed's copies of those transactions will then be " +
    'added as duplicates instead of merging',

  ids: 'Transaction IDs to approve. Give IDs or filters, not both',
  all: 'Approve every unapproved transaction in the budget. Needed when neither IDs nor filters are given',

  searchMemo: 'Only transactions whose memo contains this text (case-insensitive)',
  searchPayeeName: 'Only transactions whose payee name contains this text (case-insensitive)',
  searchAmount: 'Only transactions whose amount is exactly this, in currency units (negative for an outflow)',

  top: 'Keep the largest payees and categories up to this number; the rest are added up as "(other)"',

  days: 'Largest date difference, in days, between the transaction and a candidate (0 to 3650)',
  findSince: 'Only candidates on or after this date (YYYY-MM-DD). It narrows the window of days; it cannot widen it',
} as const;
