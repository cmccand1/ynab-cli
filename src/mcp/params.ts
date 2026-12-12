import { z } from 'zod/v3';
import { HELP } from '../lib/option-help.js';
import { CLEARED_STATUSES, FLAG_COLORS, TRANSACTION_TYPES } from '../lib/utils.js';

/**
 * Parameter fragments shared by the MCP tools. They mirror the option builders in
 * src/lib/options.ts: same names (camelCased), same wording, same validation.
 */

/**
 * A value the CLI takes in any letter case (--flag-color RED, "ynab api get") is taken the
 * same way here. The schema hosts are shown is still the plain list of values.
 */
export function anyCase<T extends z.ZodTypeAny>(schema: T, to: 'lower' | 'upper') {
  return z.preprocess(
    (value) => (typeof value !== 'string' ? value : to === 'lower' ? value.toLowerCase() : value.toUpperCase()),
    schema
  );
}

export const budgetParam = { budget: z.string().optional().describe(HELP.budget) };

export const fieldsParam = { fields: z.string().optional().describe(HELP.fields) };

export const dryRunParam = { dryRun: z.boolean().optional().describe(HELP.dryRun) };

export const activeParam = { active: z.boolean().optional().describe(HELP.active) };

/** --fields and --limit, plus --last-knowledge for endpoints that support deltas. */
export function listParams(options: { lastKnowledge?: boolean } = {}) {
  const withDelta = options.lastKnowledge !== false;
  return {
    ...fieldsParam,
    limit: z
      .number()
      .int()
      .min(1)
      .optional()
      .describe(withDelta ? `${HELP.limit}. ${HELP.limitNotInDelta}` : HELP.limit),
    ...(withDelta ? { lastKnowledge: z.number().int().min(0).optional().describe(HELP.lastKnowledge) } : {}),
  };
}

type Scope = 'account' | 'category' | 'payee' | 'month';
type Omittable = Scope | 'type' | 'approved';

/** The transaction filters; `omit` leaves out the ones the tool already fixes. */
export function transactionFilterParams(options: { omit?: Omittable[] } = {}) {
  const omit = options.omit ?? [];
  const all: Record<Omittable, z.ZodTypeAny> = {
    account: z.string().optional().describe(HELP.filterAccount),
    category: z.string().optional().describe(HELP.filterCategory),
    payee: z.string().optional().describe(HELP.filterPayee),
    month: z.string().optional().describe(HELP.filterMonth),
    type: z.enum(TRANSACTION_TYPES).optional().describe(HELP.type),
    approved: z.boolean().optional().describe(HELP.filterApproved),
  };
  const kept: Partial<Record<Omittable, z.ZodTypeAny>> = {};
  for (const name of Object.keys(all) as Omittable[]) {
    if (!omit.includes(name)) kept[name] = all[name];
  }
  return {
    ...kept,
    since: z.string().optional().describe(HELP.since),
    until: z.string().optional().describe(HELP.until),
    cleared: z.string().optional().describe(HELP.filterCleared),
    minAmount: z.number().optional().describe(HELP.minAmount),
    maxAmount: z.number().optional().describe(HELP.maxAmount),
  };
}

export const clearedParam = { cleared: z.enum(CLEARED_STATUSES).optional().describe(HELP.cleared) };

export const flagColorParam = (clearable = false) => ({
  flagColor: anyCase(clearable ? z.enum([...FLAG_COLORS, '']) : z.enum(FLAG_COLORS), 'lower')
    .optional()
    .describe(clearable ? `${HELP.flagColor}; pass "" to clear it` : HELP.flagColor),
});
