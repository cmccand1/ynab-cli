import { z } from 'zod/v3';
import { HELP } from '../../lib/option-help.js';
import {
  PAYEE_CATEGORIZATIONS,
  createPayee,
  deletePayee,
  listPayeeLocations,
  listPayeeTransactions,
  listPayees,
  updatePayee,
  viewPayee,
  viewPayeeLocation,
} from '../../lib/operations/payees.js';
import { activeParam, budgetParam, dryRunParam, fieldsParam, listParams, transactionFilterParams } from '../params.js';
import type { ToolDefinition } from '../registry.js';

export const payeeTools: ToolDefinition[] = [
  {
    name: 'list_payees',
    cli: 'payees list',
    description: 'List payees',
    params: { ...budgetParam, ...activeParam, ...listParams() },
    run: listPayees,
  },
  {
    name: 'get_payee',
    cli: 'payees view',
    description: 'Show one payee',
    params: { payee: z.string().describe(HELP.payee), ...budgetParam, ...fieldsParam },
    run: viewPayee,
  },
  {
    name: 'create_payee',
    cli: 'payees create',
    description: 'Create a payee. YNAB refuses a name that another payee already has (ignoring case)',
    params: { name: z.string().describe('Payee name'), ...budgetParam, ...dryRunParam },
    run: createPayee,
  },
  {
    name: 'update_payee',
    cli: 'payees update',
    description:
      'Rename or hide a payee, or set how YNAB categorizes its transactions. Transfer payees cannot be renamed or hidden',
    params: {
      payee: z.string().describe(HELP.payee),
      name: z.string().optional().describe('New payee name'),
      hidden: z.boolean().optional().describe('Hide the payee; pass false to show it again'),
      categorization: z
        .enum(PAYEE_CATEGORIZATIONS)
        .optional()
        .describe(
          'How new transactions for this payee are categorized: history (most recent category), fixed (always defaultCategory) or none'
        ),
      defaultCategory: z
        .string()
        .optional()
        .describe('Category always used when categorization is fixed (ID or exact name); pass "" to clear it'),
      ...budgetParam,
      ...dryRunParam,
    },
    run: updatePayee,
  },
  {
    name: 'delete_payee',
    cli: 'payees delete',
    description:
      'Delete a payee. Its transactions, scheduled transactions, rename rules and locations move to the replacement; without one they are left with no payee. Transfer payees and the Starting Balance and balance adjustment payees cannot be deleted',
    params: {
      payee: z.string().describe(HELP.payee),
      replacement: z
        .string()
        .optional()
        .describe("Payee that takes over the deleted payee's transactions (ID or exact name)"),
      ...budgetParam,
      ...dryRunParam,
    },
    // The MCP host's own approval is the confirmation, so there is no `yes` parameter
    run: (args) => deletePayee({ ...args, yes: true }),
  },
  {
    name: 'list_payee_locations',
    cli: 'payees locations',
    description: 'List payee locations: all of them, or those of one payee',
    params: {
      payee: z.string().optional().describe(HELP.payee),
      ...budgetParam,
      ...listParams({ lastKnowledge: false }),
    },
    run: listPayeeLocations,
  },
  {
    name: 'get_payee_location',
    cli: 'payees location',
    description: 'Show one payee location',
    params: { id: z.string().describe('Payee location ID'), ...budgetParam, ...fieldsParam },
    run: viewPayeeLocation,
  },
  {
    name: 'list_transactions_by_payee',
    cli: 'payees transactions',
    description: 'List the transactions of one payee',
    params: {
      payee: z.string().describe(HELP.payee),
      ...budgetParam,
      ...transactionFilterParams({ omit: ['payee'] }),
      ...listParams(),
    },
    run: listPayeeTransactions,
  },
];
