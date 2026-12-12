import { z } from 'zod/v3';
import {
  ACCOUNT_HELP,
  ACCOUNT_TYPES,
  createAccount,
  listAccountTransactions,
  listAccounts,
  reconcileAccount,
  viewAccount,
} from '../../lib/operations/accounts.js';
import { HELP } from '../../lib/option-help.js';
import { activeParam, budgetParam, dryRunParam, fieldsParam, listParams, transactionFilterParams } from '../params.js';
import type { ToolDefinition } from '../registry.js';

/** A command's description followed by its help note, on one line. */
const withNote = (description: string, note: string): string => `${description}. ${note.replace(/\n/g, ' ')}`;

export const accountTools: ToolDefinition[] = [
  {
    name: 'list_accounts',
    cli: 'accounts list',
    description: ACCOUNT_HELP.list,
    params: { ...budgetParam, ...activeParam, ...listParams() },
    run: listAccounts,
  },
  {
    name: 'get_account',
    cli: 'accounts view',
    description: ACCOUNT_HELP.view,
    params: { account: z.string().describe(HELP.account), ...budgetParam, ...fieldsParam },
    run: viewAccount,
  },
  {
    name: 'create_account',
    cli: 'accounts create',
    description: withNote(ACCOUNT_HELP.create, ACCOUNT_HELP.createNote),
    params: {
      name: z.string().describe(ACCOUNT_HELP.name),
      type: z.enum(ACCOUNT_TYPES).describe(ACCOUNT_HELP.type),
      balance: z.number().describe(ACCOUNT_HELP.openingBalance),
      ...budgetParam,
      ...dryRunParam,
    },
    run: createAccount,
  },
  {
    name: 'list_transactions_by_account',
    cli: 'accounts transactions',
    description: ACCOUNT_HELP.transactions,
    params: {
      account: z.string().describe(HELP.account),
      ...budgetParam,
      ...transactionFilterParams({ omit: ['account'] }),
      ...listParams(),
    },
    run: listAccountTransactions,
  },
  {
    name: 'reconcile_account',
    cli: 'accounts reconcile',
    description: withNote(ACCOUNT_HELP.reconcile, ACCOUNT_HELP.reconcileNote),
    params: {
      account: z.string().describe(HELP.account),
      balance: z.number().describe(ACCOUNT_HELP.statementBalance),
      adjust: z.boolean().optional().describe(ACCOUNT_HELP.adjust),
      ...budgetParam,
      ...dryRunParam,
    },
    run: reconcileAccount,
  },
];
