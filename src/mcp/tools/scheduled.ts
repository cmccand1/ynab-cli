import { z } from 'zod/v3';
import { HELP } from '../../lib/option-help.js';
import {
  SCHEDULED_HELP,
  SCHEDULE_FREQUENCIES,
  createScheduledTransaction,
  deleteScheduledTransaction,
  listScheduledTransactions,
  updateScheduledTransaction,
  viewScheduledTransaction,
  type ScheduledDeleteOptions,
} from '../../lib/operations/scheduled.js';
import { activeParam, budgetParam, dryRunParam, fieldsParam, flagColorParam, listParams } from '../params.js';
import type { ToolDefinition } from '../registry.js';

const idParam = { id: z.string().describe(HELP.scheduledId) };

/**
 * The fields of a scheduled transaction, worded as the CLI flags are: the four basics are
 * required on create, and everything is optional on update.
 */
function writeParams(mode: 'create' | 'update') {
  const update = mode === 'update';
  const basic = <T extends z.ZodTypeAny>(schema: T) => (update ? schema.optional() : schema);
  return {
    account: basic(z.string()).describe(HELP.account),
    date: basic(z.string()).describe(update ? SCHEDULED_HELP.nextDate : SCHEDULED_HELP.firstDate),
    amount: basic(z.number()).describe(HELP.amount),
    frequency: basic(z.enum(SCHEDULE_FREQUENCIES)).describe(SCHEDULED_HELP.frequency),
    payee: z.string().optional().describe(update ? SCHEDULED_HELP.updatePayee : SCHEDULED_HELP.createPayee),
    payeeName: z.string().optional().describe(HELP.payeeName),
    category: z.string().optional().describe(update ? SCHEDULED_HELP.updateCategory : HELP.category),
    memo: z.string().optional().describe(update ? SCHEDULED_HELP.updateMemo : HELP.memo),
    ...flagColorParam(update),
    ...budgetParam,
    ...dryRunParam,
  };
}

export const scheduledTools: ToolDefinition[] = [
  {
    name: 'list_scheduled_transactions',
    cli: 'scheduled list',
    description: SCHEDULED_HELP.list,
    params: { ...budgetParam, ...activeParam, ...listParams() },
    run: listScheduledTransactions,
  },
  {
    name: 'get_scheduled_transaction',
    cli: 'scheduled view',
    description: SCHEDULED_HELP.view,
    params: { ...idParam, ...budgetParam, ...fieldsParam },
    run: viewScheduledTransaction,
  },
  {
    name: 'create_scheduled_transaction',
    cli: 'scheduled create',
    description: `${SCHEDULED_HELP.create}. ${SCHEDULED_HELP.createLimits}`,
    params: writeParams('create'),
    run: createScheduledTransaction,
  },
  {
    name: 'update_scheduled_transaction',
    cli: 'scheduled update',
    description: SCHEDULED_HELP.update,
    params: { ...idParam, ...writeParams('update') },
    run: updateScheduledTransaction,
  },
  {
    name: 'delete_scheduled_transaction',
    cli: 'scheduled delete',
    description: SCHEDULED_HELP.delete,
    params: { ...idParam, ...budgetParam, ...dryRunParam },
    // The MCP host's own approval is the confirmation, so there is no `yes` parameter
    run: (args: Omit<ScheduledDeleteOptions, 'yes'>) => deleteScheduledTransaction({ ...args, yes: true }),
  },
];
