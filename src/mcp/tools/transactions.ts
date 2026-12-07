import { z } from 'zod/v3';
import { TX_HELP } from '../../lib/operations/transaction-help.js';
import {
  DEFAULT_TRANSFER_DAYS,
  approveTransactions,
  batchCreateTransactions,
  batchUpdateTransactions,
  createTransaction,
  deleteTransaction,
  findTransfers,
  importTransactions,
  listTransactions,
  searchTransactions,
  splitTransaction,
  summarizeTransactions,
  updateTransaction,
  viewTransaction,
} from '../../lib/operations/transactions.js';
import { HELP } from '../../lib/option-help.js';
import {
  budgetParam,
  clearedParam,
  dryRunParam,
  fieldsParam,
  flagColorParam,
  listParams,
  transactionFilterParams,
} from '../params.js';
import type { ToolDefinition } from '../registry.js';

const idParam = { id: z.string().describe(TX_HELP.id) };

/** Items are checked by the operation, so its errors name the item and the field. */
const jsonItems = (description: string) => z.array(z.record(z.unknown())).describe(`Array of ${description}`);

export const transactionTools: ToolDefinition[] = [
  {
    name: 'list_transactions',
    cli: 'transactions list',
    description: TX_HELP.list,
    params: { ...budgetParam, ...transactionFilterParams(), ...listParams() },
    run: listTransactions,
  },
  {
    name: 'get_transaction',
    cli: 'transactions view',
    description: TX_HELP.view,
    params: { ...idParam, ...budgetParam, ...fieldsParam },
    run: viewTransaction,
  },
  {
    name: 'create_transaction',
    cli: 'transactions create',
    description: `${TX_HELP.create}. To move money between two accounts, pass the other account's transfer_payee_id as the payee`,
    params: {
      account: z.string().describe(HELP.account),
      amount: z.number().describe(HELP.amount),
      date: z.string().optional().describe(TX_HELP.createDate),
      payee: z.string().optional().describe(TX_HELP.createPayee),
      payeeName: z.string().optional().describe(HELP.payeeName),
      category: z.string().optional().describe(HELP.category),
      memo: z.string().optional().describe(HELP.memo),
      ...clearedParam,
      approved: z.boolean().optional().describe(TX_HELP.createApproved),
      ...flagColorParam(),
      importId: z.string().optional().describe(`${TX_HELP.importId} (allowLinkedImportId)`),
      allowLinkedImportId: z.boolean().optional().describe(TX_HELP.allowLinkedImportId),
      ...budgetParam,
      ...dryRunParam,
    },
    run: createTransaction,
  },
  {
    name: 'update_transaction',
    cli: 'transactions update',
    description: `${TX_HELP.update}. YNAB does not change the date, amount or category of a split transaction`,
    params: {
      ...idParam,
      account: z.string().optional().describe(TX_HELP.updateAccount),
      amount: z.number().optional().describe(HELP.amount),
      date: z.string().optional().describe(HELP.date),
      payee: z.string().optional().describe(TX_HELP.updatePayee),
      payeeName: z.string().optional().describe(HELP.payeeName),
      category: z.string().optional().describe(TX_HELP.updateCategory),
      memo: z.string().optional().describe(TX_HELP.updateMemo),
      ...clearedParam,
      approved: z.boolean().optional().describe(HELP.approved),
      ...flagColorParam(true),
      ...budgetParam,
      ...dryRunParam,
    },
    run: updateTransaction,
  },
  {
    name: 'delete_transaction',
    cli: 'transactions delete',
    description: TX_HELP.delete,
    params: { ...idParam, ...budgetParam, ...dryRunParam },
    // The MCP host's own approval is the confirmation, so there is no `yes` parameter
    run: (args) => deleteTransaction({ ...args, yes: true }),
  },
  {
    name: 'import_transactions',
    cli: 'transactions import',
    description: TX_HELP.import,
    params: { ...budgetParam, ...dryRunParam },
    run: importTransactions,
  },
  {
    name: 'split_transaction',
    cli: 'transactions split',
    description: `${TX_HELP.split}. With force the result is the new transaction plus replaced_transaction_id`,
    params: {
      ...idParam,
      splits: jsonItems(TX_HELP.splits),
      force: z.boolean().optional().describe(TX_HELP.force),
      ...budgetParam,
      ...dryRunParam,
    },
    run: splitTransaction,
  },
  {
    name: 'batch_update_transactions',
    cli: 'transactions batch-update',
    description: `${TX_HELP.batchUpdate}. Returns { updated, transaction_ids, server_knowledge }: what YNAB saved, not what was sent`,
    params: {
      transactions: jsonItems(TX_HELP.batchUpdateTransactions),
      ...budgetParam,
      ...dryRunParam,
    },
    run: batchUpdateTransactions,
  },
  {
    name: 'batch_create_transactions',
    cli: 'transactions batch-create',
    description:
      `${TX_HELP.batchCreate}. Returns { created, transaction_ids, duplicate_import_ids, server_knowledge }; ` +
      'a transaction whose import_id already exists on its account is skipped and listed in duplicate_import_ids',
    params: {
      transactions: jsonItems(TX_HELP.batchCreateTransactions),
      allowLinkedImportId: z.boolean().optional().describe(TX_HELP.batchAllowLinkedImportId),
      ...budgetParam,
      ...dryRunParam,
    },
    run: batchCreateTransactions,
  },
  {
    name: 'approve_transactions',
    cli: 'transactions approve',
    description:
      `${TX_HELP.approve}. Returns { approved, transaction_ids, server_knowledge }: what YNAB saved. ` +
      'A split transaction is approved as a whole',
    params: {
      ids: z.array(z.string()).optional().describe(TX_HELP.ids),
      ...budgetParam,
      ...transactionFilterParams({ omit: ['type', 'approved'] }),
      all: z.boolean().optional().describe(TX_HELP.all),
      ...dryRunParam,
    },
    run: approveTransactions,
  },
  {
    name: 'search_transactions',
    cli: 'transactions search',
    description: `${TX_HELP.search}. At least one of memo, payeeName and amount is needed; given together, all must match`,
    params: {
      memo: z.string().optional().describe(TX_HELP.searchMemo),
      payeeName: z.string().optional().describe(TX_HELP.searchPayeeName),
      amount: z.number().optional().describe(TX_HELP.searchAmount),
      ...budgetParam,
      ...transactionFilterParams(),
      ...listParams(),
    },
    run: searchTransactions,
  },
  {
    name: 'summarize_transactions',
    cli: 'transactions summary',
    description: TX_HELP.summary,
    params: {
      ...budgetParam,
      ...transactionFilterParams(),
      top: z.number().int().min(1).optional().describe(TX_HELP.top),
    },
    run: summarizeTransactions,
  },
  {
    name: 'find_transfer_candidates',
    cli: 'transactions find-transfers',
    description: `${TX_HELP.findTransfers}. Nothing is changed`,
    params: {
      ...idParam,
      days: z.number().int().min(0).optional().describe(`${TX_HELP.days} (default: ${DEFAULT_TRANSFER_DAYS})`),
      since: z.string().optional().describe(TX_HELP.findSince),
      ...budgetParam,
    },
    run: findTransfers,
  },
];
