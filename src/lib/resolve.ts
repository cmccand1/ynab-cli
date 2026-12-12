import { client } from './api-client.js';
import { YnabCliError } from './errors.js';

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** YNAB IDs for budgets, accounts, categories, groups and payees are UUIDs. */
export function isId(value: string): boolean {
  return UUID_PATTERN.test(value.trim());
}

interface Named {
  id: string;
  name: string;
  deleted?: boolean;
}

interface Candidate extends Named {
  /** Extra text that tells same-named entries apart (a category's group, "closed", "hidden") */
  context?: string;
  /** Closed accounts and hidden categories lose to a live entry with the same name */
  inactive?: boolean;
}

/**
 * Pick the one entry called `name`: an exact match first, then ignoring case.
 * Among several, a single live one wins; otherwise the caller must pass an ID.
 * Surrounding whitespace counts on neither side: a name YNAB stores as "Cash " is "Cash".
 */
function pickByName(kind: string, listCommand: string, name: string, candidates: Candidate[]): Candidate {
  const live = candidates.filter((c) => !c.deleted);
  const wanted = name.trim();
  let matches = live.filter((c) => c.name.trim() === wanted);
  if (matches.length === 0) {
    matches = live.filter((c) => c.name.trim().toLowerCase() === wanted.toLowerCase());
  }
  if (matches.length > 1) {
    const active = matches.filter((c) => !c.inactive);
    if (active.length === 1) matches = active;
  }

  if (matches.length === 0) {
    throw new YnabCliError(`No ${kind} is named "${name}".`, 404, {
      hint: `Run "${listCommand}" for names and IDs, then pass the ID or the exact name.`,
    });
  }
  if (matches.length > 1) {
    const list = matches.map((c) => `${c.id}${c.context ? ` (${c.context})` : ''}`).join(', ');
    throw new YnabCliError(`${matches.length} ${kind} entries are named "${name}": ${list}.`, 409, {
      hint: 'Pass the ID of the one you mean.',
    });
  }
  return matches[0];
}

/** An empty reference is refused before the lookup request, not after it. */
function requireValue(kind: string, listCommand: string, value: string): void {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new YnabCliError(`The ${kind} cannot be empty.`, 400, {
      hint: `Pass an ID or an exact name. Run "${listCommand}" to see them.`,
    });
  }
}

/**
 * Every flag and argument that refers to an account, category, category group or payee
 * accepts its ID or its exact name. An ID is used as given (no request); a name costs one
 * list request to look up.
 */
export async function resolveAccountId(value: string, budgetId?: string): Promise<string> {
  if (isId(value)) return value.trim();
  requireValue('account', 'ynab accounts list', value);
  const { accounts } = await client.getAccounts(budgetId);
  return pickByName(
    'account',
    'ynab accounts list',
    value,
    accounts.map((a) => ({
      id: a.id,
      name: a.name,
      deleted: a.deleted,
      inactive: a.closed,
      context: a.closed ? 'closed' : a.type,
    }))
  ).id;
}

export async function resolveCategoryId(value: string, budgetId?: string): Promise<string> {
  if (isId(value)) return value.trim();
  requireValue('category', 'ynab categories list', value);
  const { category_groups } = await client.getCategories(budgetId);
  return pickByName(
    'category',
    'ynab categories list',
    value,
    category_groups
      .filter((g) => !g.deleted)
      .flatMap((g) =>
        g.categories.map((c) => ({
          id: c.id,
          name: c.name,
          deleted: c.deleted,
          inactive: c.hidden,
          context: `in "${g.name}"${c.hidden ? ', hidden' : ''}`,
        }))
      )
  ).id;
}

export async function resolveCategoryGroupId(value: string, budgetId?: string): Promise<string> {
  if (isId(value)) return value.trim();
  requireValue('category group', 'ynab categories list', value);
  const { category_groups } = await client.getCategories(budgetId);
  return pickByName(
    'category group',
    'ynab categories list',
    value,
    category_groups.map((g) => ({
      id: g.id,
      name: g.name,
      deleted: g.deleted,
      inactive: g.hidden,
      context: g.hidden ? 'hidden' : undefined,
    }))
  ).id;
}

export async function resolvePayeeId(value: string, budgetId?: string): Promise<string> {
  if (isId(value)) return value.trim();
  requireValue('payee', 'ynab payees list', value);
  const { payees } = await client.getPayees(budgetId);
  return pickByName(
    'payee',
    'ynab payees list',
    value,
    payees.map((p) => ({ id: p.id, name: p.name, deleted: p.deleted }))
  ).id;
}

/** Help text for a flag or argument that takes an ID or a name. */
export function idOrName(kind: string): string {
  return `${kind} ID or exact name`;
}
