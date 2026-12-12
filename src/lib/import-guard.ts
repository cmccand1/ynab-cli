import { client } from './api-client.js';
import { YnabCliError } from './errors.js';

interface NewTransaction {
  account_id?: unknown;
  import_id?: unknown;
}

/**
 * YNAB never merges a bank-feed import into a transaction that already has an import_id, so an
 * import_id on a linked account guarantees a duplicate once the feed imports the same transaction.
 * Refuse unless the caller opts in. Costs one accounts request, and only when an import_id is present.
 */
export async function assertNoImportIdsOnLinkedAccounts(
  transactions: NewTransaction[],
  budgetId?: string
): Promise<void> {
  const withImportId = transactions.filter((t) => typeof t.import_id === 'string' && t.import_id !== '');
  if (withImportId.length === 0) return;

  const { accounts } = await client.getAccounts(budgetId);
  const linked = new Map(accounts.filter((a) => a.direct_import_linked).map((a) => [a.id, a.name]));
  const names = [...new Set(withImportId.map((t) => linked.get(t.account_id as string)).filter(Boolean))];
  if (names.length === 0) return;

  const one = names.length === 1;
  throw new YnabCliError(
    `${names.map((n) => `"${n}"`).join(', ')} ${one ? 'is' : 'are'} linked to a bank feed, and a transaction ` +
      `created there with an import ID would appear twice: YNAB never merges the feed's copy of a ` +
      'transaction into one that already has an import ID.',
    409,
    {
      hint:
        'Leave out the import ID (and check for an existing transaction first), or pass ' +
        '--allow-linked-import-id if the feed will never import this transaction.',
    }
  );
}
