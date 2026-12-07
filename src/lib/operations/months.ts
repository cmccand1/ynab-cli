import { client } from '../api-client.js';
import { parseMonth } from '../dates.js';
import { onlyActive, shapeItem, shapeList, validateListOptions, type ListOutputOptions } from '../list.js';
import { listTransactions, type TransactionListOptions } from './transaction-list.js';

/** Wording shared by the months and money-movements commands and their MCP tools. */
export const MONTH_HELP = {
  group: 'Budget months: what was assigned, spent and left in each category, month by month',
  list: 'List the budget months, each with its income, assigned, activity, Ready to Assign and age of money',
  view:
    'Show one budget month: its totals and every category with what was assigned, spent and is available that month',
  transactions: 'List the transactions of one budget month',
} as const;

export const MONEY_MOVEMENT_HELP = {
  group: 'Money moved between categories, as YNAB records it when you assign or move money',
  list:
    'List money movements: each moves an amount from one category (from_category_id) to another ' +
    '(to_category_id) in a budget month. Movements made together share a money_movement_group_id',
  groups: 'List money movement groups: the moves made together in one action, with when and by whom',
  month: 'Only this budget month (YYYY-MM, or "current"); every month when omitted',
} as const;

export async function listMonths(o: { budget?: string; active?: boolean } & ListOutputOptions) {
  validateListOptions(o);
  const result = await client.getBudgetMonths(o.budget, o.lastKnowledge);
  return shapeList('months', onlyActive(result.months, o.active), result.server_knowledge, o);
}

export async function viewMonth(o: { month: string; budget?: string; fields?: string }) {
  const month = parseMonth(o.month);
  validateListOptions({ fields: o.fields });
  return shapeItem(await client.getBudgetMonth(month, o.budget), o.fields);
}

export async function listMonthTransactions(o: TransactionListOptions & { month: string }) {
  return listTransactions(o);
}

export interface MoneyMovementListOptions extends Omit<ListOutputOptions, 'lastKnowledge'> {
  /** YYYY-MM, YYYY-MM-DD or current; every month when omitted */
  month?: string;
  budget?: string;
}

/**
 * The month for the money movement requests. Their API documentation does not promise to take
 * "current" as the months endpoints do, so it is sent as the current calendar month in UTC,
 * which is how YNAB defines it.
 */
function movementMonth(input: string | undefined): string | undefined {
  if (input === undefined) return undefined;
  const month = parseMonth(input);
  return month === 'current' ? `${new Date().toISOString().slice(0, 7)}-01` : month;
}

export async function listMoneyMovements(o: MoneyMovementListOptions) {
  const month = movementMonth(o.month);
  validateListOptions(o);
  const result = await client.getMoneyMovements(month, o.budget);
  return shapeList('money_movements', result.money_movements, result.server_knowledge, o);
}

export async function listMoneyMovementGroups(o: MoneyMovementListOptions) {
  const month = movementMonth(o.month);
  validateListOptions(o);
  const result = await client.getMoneyMovementGroups(month, o.budget);
  return shapeList('money_movement_groups', result.money_movement_groups, result.server_knowledge, o);
}
