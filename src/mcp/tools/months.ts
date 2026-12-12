import { z } from 'zod/v3';
import {
  MONEY_MOVEMENT_HELP,
  MONTH_HELP,
  listMoneyMovementGroups,
  listMoneyMovements,
  listMonthTransactions,
  listMonths,
  viewMonth,
} from '../../lib/operations/months.js';
import { HELP } from '../../lib/option-help.js';
import { activeParam, budgetParam, fieldsParam, listParams, transactionFilterParams } from '../params.js';
import type { ToolDefinition } from '../registry.js';

const monthParam = { month: z.string().describe(HELP.month) };
const monthFilterParam = { month: z.string().optional().describe(MONEY_MOVEMENT_HELP.month) };

export const monthTools: ToolDefinition[] = [
  {
    name: 'list_budget_months',
    cli: 'months list',
    description: MONTH_HELP.list,
    params: { ...budgetParam, ...activeParam, ...listParams() },
    run: listMonths,
  },
  {
    name: 'get_budget_month',
    cli: 'months view',
    description: MONTH_HELP.view,
    params: { ...monthParam, ...budgetParam, ...fieldsParam },
    run: viewMonth,
  },
  {
    name: 'list_transactions_by_month',
    cli: 'months transactions',
    description: MONTH_HELP.transactions,
    params: { ...monthParam, ...budgetParam, ...transactionFilterParams({ omit: ['month'] }), ...listParams() },
    run: listMonthTransactions,
  },
  {
    name: 'list_money_movements',
    cli: 'money-movements list',
    description: MONEY_MOVEMENT_HELP.list,
    params: { ...monthFilterParam, ...budgetParam, ...listParams({ lastKnowledge: false }) },
    run: listMoneyMovements,
  },
  {
    name: 'list_money_movement_groups',
    cli: 'money-movements groups',
    description: MONEY_MOVEMENT_HELP.groups,
    params: { ...monthFilterParam, ...budgetParam, ...listParams({ lastKnowledge: false }) },
    run: listMoneyMovementGroups,
  },
];
