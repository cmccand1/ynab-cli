import { z } from 'zod/v3';
import { BUDGET_HELP, listBudgets, viewBudget, viewBudgetSettings } from '../../lib/operations/budgets.js';
import { HELP } from '../../lib/option-help.js';
import { fieldsParam, listParams } from '../params.js';
import type { ToolDefinition } from '../registry.js';

const budgetArg = { budget: z.string().optional().describe(BUDGET_HELP.viewBudget) };

export const budgetTools: ToolDefinition[] = [
  {
    name: 'list_budgets',
    cli: 'budgets list',
    description: BUDGET_HELP.list,
    params: {
      includeAccounts: z.boolean().optional().describe(BUDGET_HELP.includeAccounts),
      ...listParams({ lastKnowledge: false }),
    },
    run: listBudgets,
  },
  {
    name: 'get_budget',
    cli: 'budgets view',
    description: `${BUDGET_HELP.view}. With lastKnowledge the result is { budget, server_knowledge }`,
    params: {
      ...budgetArg,
      ...fieldsParam,
      lastKnowledge: z.number().int().min(0).optional().describe(HELP.lastKnowledge),
    },
    run: viewBudget,
  },
  {
    name: 'get_budget_settings',
    cli: 'budgets settings',
    description: BUDGET_HELP.settings,
    params: { ...budgetArg, ...fieldsParam },
    run: viewBudgetSettings,
  },
];
