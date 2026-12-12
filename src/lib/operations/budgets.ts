import { client } from '../api-client.js';
import { config } from '../config.js';
import { YnabCliError } from '../errors.js';
import { shapeItem, shapeList, validateListOptions, type ListOutputOptions } from '../list.js';

/** Wording shared by the budgets commands and their MCP tools. */
export const BUDGET_HELP = {
  group: 'List budgets, show one, and choose the default budget for other commands',
  list: 'List the budgets this token can open, most recently used first as YNAB orders them',
  includeAccounts: 'Include each budget\'s accounts',
  view:
    'Show a whole budget: every account, category, payee, transaction and scheduled transaction in one ' +
    'large answer. Narrow it with --fields, or use the list commands of each resource instead',
  viewBudget: 'Budget ID or name (default: the default budget)',
  settings: 'Show the date and currency format of a budget',
  setDefault: 'Make a budget the default for every command that takes --budget, saved in the ynab-cli config file',
  getDefault: 'Show the default budget and where it comes from: the config file, or YNAB_BUDGET_ID. Sends no request',
  clearDefault: 'Forget the default budget saved in the config file. YNAB_BUDGET_ID, if set, still applies',
} as const;

export async function listBudgets(o: { includeAccounts?: boolean } & Omit<ListOutputOptions, 'lastKnowledge'>) {
  validateListOptions(o);
  const { budgets } = await client.getBudgets(o.includeAccounts ?? false);
  return shapeList('budgets', budgets, undefined, o);
}

export async function viewBudget(o: { budget?: string; fields?: string; lastKnowledge?: number }) {
  validateListOptions({ fields: o.fields, lastKnowledge: o.lastKnowledge });
  const { budget, server_knowledge } = await client.getBudget(o.budget, o.lastKnowledge);
  const shaped = shapeItem(budget, o.fields);
  return o.lastKnowledge !== undefined ? { budget: shaped, server_knowledge } : shaped;
}

export async function viewBudgetSettings(o: { budget?: string; fields?: string }) {
  validateListOptions({ fields: o.fields });
  return shapeItem(await client.getBudgetSettings(o.budget), o.fields);
}

export type DefaultBudget = { id: string; name?: string; source: 'config' | 'environment' } | null;

/** The default budget as getBudgetId would use it: the config file first, then YNAB_BUDGET_ID. */
export function getDefaultBudget(): { default_budget: DefaultBudget } {
  const configured = config.getDefaultBudget();
  if (configured) return { default_budget: { id: configured, source: 'config' } };
  const fromEnvironment = process.env.YNAB_BUDGET_ID?.trim();
  if (fromEnvironment) return { default_budget: { id: fromEnvironment, source: 'environment' } };
  return { default_budget: null };
}

export async function setDefaultBudget(o: { budget: string }): Promise<{ default_budget: DefaultBudget }> {
  if (typeof o.budget !== 'string' || o.budget.trim() === '') {
    throw new YnabCliError('The budget cannot be empty.', 400, { hint: 'Run "ynab budgets list" for IDs and names.' });
  }
  const id = await client.getBudgetId(o.budget);
  const { budgets } = await client.getBudgets();
  const budget = budgets.find((b) => b.id === id);
  if (!budget) {
    throw new YnabCliError(`No budget with ID ${id} is open to this token.`, 404, {
      hint: 'Run "ynab budgets list" for IDs and names.',
    });
  }
  config.setDefaultBudget(budget.id);
  return { default_budget: { id: budget.id, name: budget.name, source: 'config' } };
}

export function clearDefaultBudget(): { default_budget: DefaultBudget } {
  config.clearDefaultBudget();
  return getDefaultBudget();
}
