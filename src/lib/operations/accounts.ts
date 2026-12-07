import type * as ynab from 'ynab';
import { client } from '../api-client.js';
import { todayDate } from '../dates.js';
import { dryRunResult, planRequest, type PlannedRequest } from '../dry-run.js';
import { describeError, YnabCliError } from '../errors.js';
import { onlyActive, shapeItem, shapeList, validateListOptions, type ListOutputOptions } from '../list.js';
import { resolveAccountId } from '../resolve.js';
import { milliunitsToAmount, raw, type Raw } from '../utils.js';
import { listTransactions, type TransactionListOptions } from './transaction-list.js';
import { toMilliunits } from './write-fields.js';

/** Every account type YNAB has (the SDK's AccountType). */
export const ACCOUNT_TYPES = [
  'checking',
  'savings',
  'cash',
  'creditCard',
  'lineOfCredit',
  'otherAsset',
  'otherLiability',
  'mortgage',
  'autoLoan',
  'studentLoan',
  'personalLoan',
  'medicalDebt',
  'otherDebt',
] as const satisfies readonly ynab.AccountType[];
export type AccountType = (typeof ACCOUNT_TYPES)[number];

/**
 * Wording shared by the CLI help and the MCP tool descriptions, so the two cannot drift.
 * The notes are broken into lines for --help; the MCP descriptions join them.
 */
export const ACCOUNT_HELP = {
  list: 'List accounts with their balances, closed accounts included',
  view: 'Show one account: its type, balances, and whether it is closed or linked to a bank',
  create:
    'Create an account with an opening balance. A name that an open account already has (ignoring case) is refused, because accounts are referred to by name',
  createNote: [
    'Types YNAB documents for new accounts: checking, savings, cash, creditCard, otherAsset,',
    'otherLiability. The other types are sent as given and YNAB may refuse them.',
    'The YNAB API cannot rename, close or delete an account: do that in the YNAB app.',
  ].join('\n'),
  name: 'Account name',
  type: 'Account type',
  openingBalance: 'Opening balance in currency units; negative for money owed (for example -250.00 on a credit card)',
  transactions: 'List the transactions of one account',
  reconcile:
    "Reconcile an account against its real cleared balance: check that YNAB's cleared balance equals it, then mark every cleared transaction reconciled. Uncleared (pending) transactions are left alone",
  reconcileNote: [
    "The result holds the statement balance, YNAB's cleared balance before the run, their",
    'difference (difference_amount = statement balance - cleared balance) and the IDs of the',
    'transactions marked reconciled. A difference is an error unless an adjustment was asked',
    'for; a dry run reports it as would_fail: true instead of failing.',
    "The YNAB API cannot set the account's last-reconciled date: press Reconcile in the YNAB",
    'app to record it.',
  ].join('\n'),
  statementBalance:
    'The real cleared balance from the bank, in currency units; negative for money owed (for example -2965.38 on a credit card)',
  adjust:
    'When the cleared balance differs, record the difference as a "Reconciliation Balance Adjustment" transaction in Ready to Assign, dated today, instead of failing',
} as const;

export async function listAccounts(o: { budget?: string; active?: boolean } & ListOutputOptions) {
  validateListOptions(o);
  const result = await client.getAccounts(o.budget, o.lastKnowledge);
  const rows = onlyActive(result.accounts, o.active, (account) => account.closed);
  return shapeList('accounts', rows, result.server_knowledge, o);
}

export async function viewAccount(o: { account: string; budget?: string; fields?: string }) {
  const id = await resolveAccountId(o.account, o.budget);
  return shapeItem(await client.getAccount(id, o.budget), o.fields);
}

export interface AccountCreateOptions {
  name: string;
  type: AccountType;
  /** Opening balance in currency units; negative for money owed */
  balance: number;
  budget?: string;
  dryRun?: boolean;
}

export async function createAccount(o: AccountCreateOptions) {
  const name = typeof o.name === 'string' ? o.name.trim() : '';
  if (name === '') {
    throw new YnabCliError('Account name cannot be empty.', 400);
  }
  if (!(ACCOUNT_TYPES as readonly string[]).includes(o.type)) {
    throw new YnabCliError(`Invalid account type "${o.type}". Use one of: ${ACCOUNT_TYPES.join(', ')}.`, 400);
  }
  const balance = toMilliunits(o.balance, 'Opening balance');

  // Accounts are referred to by name: a second open account with this name would make every
  // later reference by name ambiguous
  const { accounts } = await client.getAccounts(o.budget);
  const existing = accounts.find(
    (account) => !account.deleted && !account.closed && account.name.trim().toLowerCase() === name.toLowerCase()
  );
  if (existing) {
    throw new YnabCliError(`An open account is already named "${existing.name}".`, 409, {
      hint: `Its ID is ${existing.id}. Use that account, or create this one under a different name.`,
    });
  }

  const body: ynab.PostAccountWrapper = {
    // The SDK types only the six types YNAB documents for new accounts; the others are sent
    // as given, for YNAB to accept or refuse
    account: { name, type: o.type as ynab.SaveAccountType, balance },
  };
  if (o.dryRun) {
    return dryRunResult([await planRequest('POST', '/accounts', body, o.budget)]);
  }
  return client.createAccount(body, o.budget);
}

export async function listAccountTransactions(o: TransactionListOptions & { account: string }) {
  return listTransactions(o);
}

/** Transactions per PATCH when marking them reconciled */
const RECONCILE_CHUNK = 500;

/** YNAB's own payee for reconciliation adjustments; a payee name matches the existing payee */
const ADJUSTMENT_PAYEE = 'Reconciliation Balance Adjustment';

export interface AccountReconcileOptions {
  account: string;
  /** The real cleared balance (from the bank) in currency units; negative for money owed */
  balance: number;
  /** Record a difference as a balance adjustment transaction instead of failing */
  adjust?: boolean;
  budget?: string;
  dryRun?: boolean;
}

/**
 * outputJson converts amounts by key name and does not know `statement_balance`
 * (isAmountField in utils.ts), so this one value is converted here. raw() keeps it from
 * being converted a second time if the converter learns the key.
 */
function statementBalance(milliunits: number): Raw {
  return raw(milliunitsToAmount(milliunits));
}

/** The Ready to Assign category, which a balance adjustment is recorded against. */
async function findReadyToAssignId(budget?: string): Promise<string> {
  const { category_groups } = await client.getCategories(budget);
  const readyToAssign = category_groups
    .find((group) => group.name === 'Internal Master Category')
    ?.categories.find((category) => category.name.startsWith('Inflow'));
  if (!readyToAssign) {
    throw new YnabCliError(
      'YNAB did not list the "Inflow: Ready to Assign" category, so the balance adjustment cannot be categorized.',
      502,
      {
        hint: 'Nothing was written. Enter the adjustment in the YNAB app (or with "ynab transactions create"), then reconcile again without adjust.',
      }
    );
  }
  return readyToAssign.id;
}

/**
 * A write failed after earlier ones went through: report the failure with its own status,
 * what is already in YNAB, and that running the command again finishes the job.
 */
function stoppedPartWay(
  error: unknown,
  applied: { adjustmentId: string | null; reconciled: number; total: number; accountId: string }
): YnabCliError {
  const cause = describeError(error);
  const done: string[] = [];
  if (applied.adjustmentId) done.push(`adjustment transaction ${applied.adjustmentId} created`);
  done.push(`${applied.reconciled} of ${applied.total} cleared transactions marked reconciled`);
  return new YnabCliError(
    `Reconciling stopped part-way. Already applied: ${done.join('; ')}. The request that failed: ${cause.detail}`,
    cause.statusCode,
    {
      hint:
        'Running the same command again is safe: it continues with the transactions that are still cleared, and the ' +
        'difference is recomputed from YNAB\'s cleared balance, so the adjustment is not recorded twice. ' +
        `See what is reconciled with "ynab accounts transactions ${applied.accountId} --cleared reconciled".` +
        (cause.hint ? ` ${cause.hint}` : ''),
    }
  );
}

/**
 * Reconcile an account against its real cleared balance: when YNAB's cleared balance equals
 * it (or the difference is recorded as an adjustment), mark every cleared transaction
 * reconciled. Amounts in the result are milliunits, converted on output like any other
 * (statement_balance is the exception, see statementBalance); difference = statement - cleared.
 */
export async function reconcileAccount(o: AccountReconcileOptions) {
  const statement = toMilliunits(o.balance, 'Balance');

  const accountId = await resolveAccountId(o.account, o.budget);
  const account = await client.getAccount(accountId, o.budget);
  const { transactions } = await client.getTransactionsByAccount(accountId, { budgetId: o.budget });

  const difference = statement - account.cleared_balance;
  const summary = {
    account_id: accountId,
    account_name: account.name,
    statement_balance: statementBalance(statement),
    cleared_balance: account.cleared_balance,
    difference_amount: difference,
  };

  if (difference !== 0 && !o.adjust) {
    if (o.dryRun) {
      // The real run stops here and sends nothing, so the preview has no requests
      return dryRunResult([], { ...summary, reconciled: 0, transaction_ids: [], would_fail: true });
    }
    throw new YnabCliError(
      `The cleared balance of "${account.name}" in YNAB is ${milliunitsToAmount(account.cleared_balance)}, ` +
        `not ${milliunitsToAmount(statement)} (difference ${milliunitsToAmount(difference)}). Nothing was changed.`,
      409,
      {
        hint:
          `Compare the statement with "ynab accounts transactions ${accountId} --cleared cleared,uncleared" to find ` +
          'what differs, or reconcile again with adjust set (--adjust) to record the difference as a balance ' +
          'adjustment transaction.',
      }
    );
  }

  const ids = transactions.filter((t) => !t.deleted && t.cleared === 'cleared').map((t) => t.id);

  // All reads and checks come before the first write
  const adjustment: ynab.PostTransactionsWrapper | undefined =
    difference !== 0
      ? {
          transaction: {
            account_id: accountId,
            date: todayDate(),
            amount: difference,
            payee_name: ADJUSTMENT_PAYEE,
            category_id: await findReadyToAssignId(o.budget),
            memo: 'Entered by ynab accounts reconcile',
            cleared: 'reconciled',
            approved: true,
          },
        }
      : undefined;

  const chunks: ynab.PatchTransactionsWrapper[] = [];
  for (let i = 0; i < ids.length; i += RECONCILE_CHUNK) {
    chunks.push({
      transactions: ids.slice(i, i + RECONCILE_CHUNK).map((id) => ({ id, cleared: 'reconciled' as const })),
    });
  }

  if (o.dryRun) {
    const requests: PlannedRequest[] = [];
    if (adjustment) requests.push(await planRequest('POST', '/transactions', adjustment, o.budget));
    for (const chunk of chunks) requests.push(await planRequest('PATCH', '/transactions', chunk, o.budget));
    return dryRunResult(requests, { ...summary, reconciled: ids.length, transaction_ids: ids, would_fail: false });
  }

  // The adjustment goes first: once it exists the cleared balance matches, so a failure
  // while marking transactions leaves nothing that a second run cannot finish
  let adjustmentId: string | null = null;
  if (adjustment) {
    const created = await client.createTransaction(adjustment, o.budget);
    if (!created?.id) {
      throw new YnabCliError(
        'YNAB did not return the adjustment transaction, so no transaction was marked reconciled.',
        502,
        {
          hint: 'Running the same command again is safe: the difference is recomputed from YNAB\'s cleared balance, so the adjustment is not recorded twice.',
        }
      );
    }
    adjustmentId = created.id;
  }

  // What YNAB says it saved, which is what the result reports
  const reconciledIds: string[] = [];
  for (const [index, chunk] of chunks.entries()) {
    try {
      const result = await client.updateTransactions(chunk, o.budget);
      reconciledIds.push(...(result.transaction_ids ?? []));
    } catch (error) {
      const nothingWritten = adjustmentId === null && index === 0;
      if (nothingWritten) throw error;
      throw stoppedPartWay(error, {
        adjustmentId,
        reconciled: reconciledIds.length,
        total: ids.length,
        accountId,
      });
    }
  }

  return {
    ...summary,
    reconciled: reconciledIds.length,
    transaction_ids: reconciledIds,
    adjustment_transaction_id: adjustmentId,
  };
}
