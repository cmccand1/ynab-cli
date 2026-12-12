import { client } from '../api-client.js';
import { requireConfirmation } from '../command-utils.js';
import { dryRunResult, planRequest } from '../dry-run.js';
import { YnabCliError } from '../errors.js';
import { onlyActive, shapeItem, shapeList, validateListOptions, type ListOutputOptions } from '../list.js';
import { resolveCategoryId, resolvePayeeId } from '../resolve.js';
import { listTransactions, type TransactionListOptions } from './transaction-list.js';

export const PAYEE_CATEGORIZATIONS = ['history', 'fixed', 'none'] as const;
export type PayeeCategorization = (typeof PAYEE_CATEGORIZATIONS)[number];

export async function listPayees(o: { budget?: string; active?: boolean } & ListOutputOptions) {
  validateListOptions(o);
  const result = await client.getPayees(o.budget, o.lastKnowledge);
  const rows = onlyActive(result.payees, o.active, (payee) => payee.hidden === true);
  return shapeList('payees', rows, result.server_knowledge, o);
}

export async function viewPayee(o: { payee: string; budget?: string; fields?: string }) {
  validateListOptions({ fields: o.fields });
  const id = await resolvePayeeId(o.payee, o.budget);
  return shapeItem(await client.getPayee(id, o.budget), o.fields);
}

function cleanName(name: string, what: string): string {
  const trimmed = name.trim();
  if (trimmed === '') {
    throw new YnabCliError(`${what} name cannot be empty.`, 400);
  }
  return trimmed;
}

export async function createPayee(o: { name: string; budget?: string; dryRun?: boolean }) {
  const body = { payee: { name: cleanName(o.name, 'Payee') } };
  if (o.dryRun) {
    return dryRunResult([await planRequest('POST', '/payees', body, o.budget)]);
  }
  return client.createPayee(body, o.budget);
}

export interface PayeeUpdateOptions {
  payee: string;
  name?: string;
  hidden?: boolean;
  categorization?: PayeeCategorization;
  /** Category ID or name; "" clears it */
  defaultCategory?: string;
  budget?: string;
  dryRun?: boolean;
}

export async function updatePayee(o: PayeeUpdateOptions) {
  const fields: {
    name?: string;
    hidden?: boolean;
    categorization?: PayeeCategorization;
    default_category_id?: string | null;
  } = {};
  if (o.name !== undefined) fields.name = cleanName(o.name, 'Payee');
  if (o.hidden !== undefined) fields.hidden = o.hidden;
  if (o.categorization !== undefined) {
    if (!PAYEE_CATEGORIZATIONS.includes(o.categorization)) {
      throw new YnabCliError(
        `Invalid categorization "${o.categorization}". Use one of: ${PAYEE_CATEGORIZATIONS.join(', ')}.`,
        400
      );
    }
    fields.categorization = o.categorization;
  }
  if (Object.keys(fields).length === 0 && o.defaultCategory === undefined) {
    throw new YnabCliError('Nothing to update.', 400, {
      hint: 'Pass at least one of --name, --hidden, --categorization, --default-category. Example: ynab payees update <payee> --name "Corner Cafe"',
    });
  }

  const id = await resolvePayeeId(o.payee, o.budget);
  if (o.defaultCategory !== undefined) {
    fields.default_category_id =
      o.defaultCategory.trim() === '' ? null : await resolveCategoryId(o.defaultCategory, o.budget);
  }

  const body = { payee: fields };
  if (o.dryRun) {
    return dryRunResult([await planRequest('PATCH', `/payees/${id}`, body, o.budget)]);
  }
  return client.updatePayee(id, body, o.budget);
}

export interface PayeeDeleteOptions {
  payee: string;
  /** Payee (ID or name) that takes over the deleted payee's transactions */
  replacement?: string;
  yes?: boolean;
  budget?: string;
  dryRun?: boolean;
}

export async function deletePayee(o: PayeeDeleteOptions) {
  if (!o.dryRun) requireConfirmation('payee', o.yes, 'ynab payees delete <payee> --yes');
  const id = await resolvePayeeId(o.payee, o.budget);
  const replacementId = o.replacement !== undefined ? await resolvePayeeId(o.replacement, o.budget) : undefined;
  if (replacementId === id) {
    throw new YnabCliError('--replacement is the payee being deleted. Pass a different payee.', 400);
  }

  if (o.dryRun) {
    const query = replacementId ? `?replacement_payee_id=${replacementId}` : '';
    return dryRunResult([await planRequest('DELETE', `/payees/${id}${query}`, undefined, o.budget)], {
      transactions_move_to: replacementId ?? null,
    });
  }

  return client.deletePayee(id, replacementId, o.budget);
}

export async function listPayeeLocations(
  o: { payee?: string; budget?: string } & Omit<ListOutputOptions, 'lastKnowledge'>
) {
  validateListOptions(o);
  const locations =
    o.payee !== undefined
      ? await client.getPayeeLocationsByPayee(await resolvePayeeId(o.payee, o.budget), o.budget)
      : await client.getPayeeLocations(o.budget);
  return shapeList('payee_locations', locations, undefined, o);
}

export async function viewPayeeLocation(o: { id: string; budget?: string; fields?: string }) {
  validateListOptions({ fields: o.fields });
  return shapeItem(await client.getPayeeLocation(o.id, o.budget), o.fields);
}

export async function listPayeeTransactions(o: TransactionListOptions & { payee: string }) {
  return listTransactions(o);
}
