import dayjs from 'dayjs';
import * as ynab from 'ynab';
import { client } from '../api-client.js';
import { requireConfirmation } from '../command-utils.js';
import { parseDate, todayDate } from '../dates.js';
import { dryRunResult, planRequest, type PlannedRequest } from '../dry-run.js';
import { describeError, YnabCliError } from '../errors.js';
import { onlyActive, shapeItem, shapeList, validateListOptions, type ListOutputOptions } from '../list.js';
import { CLEAR_WITH_EMPTY, HELP } from '../option-help.js';
import {
  buildSharedWriteFields,
  checkSharedWriteInput,
  type SharedWriteFields,
  type SharedWriteInput,
} from './write-fields.js';

export type ScheduleFrequency = ynab.ScheduledTransactionFrequency;

/** Every frequency YNAB accepts, taken from the SDK so the list cannot fall behind it. */
export const SCHEDULE_FREQUENCIES = Object.values(ynab.ScheduledTransactionFrequency) as [
  ScheduleFrequency,
  ...ScheduleFrequency[],
];

/** YNAB takes a schedule date only in the future and at most this many years ahead. */
const MAX_YEARS_AHEAD = 5;

/** Wording shared by the `ynab scheduled` commands and their MCP tools. */
export const SCHEDULED_HELP = {
  group: 'List, create, change and delete scheduled (upcoming and repeating) transactions',

  list:
    'List scheduled transactions: the upcoming and repeating transactions YNAB enters on their dates. ' +
    'Each has its next date (date_next), frequency, amount, account, payee and category',
  view:
    'Show one scheduled transaction: its first and next date, frequency, amount, account, payee and category, ' +
    'plus the subtransactions of a split',
  create:
    `Create a scheduled transaction: YNAB enters it on its first date (in the future, at most ${MAX_YEARS_AHEAD} years ahead) ` +
    'and then again at the chosen frequency. Returns the scheduled transaction',
  createLimits:
    'The YNAB API cannot create a split scheduled transaction and does not accept a credit card payment category',
  update:
    'Change a scheduled transaction and return it as saved: only what is passed changes, the rest is kept. ' +
    'An empty string clears the payee, category, memo or flag color',
  delete:
    'Delete a scheduled transaction and return it. One that has already produced transactions is first moved ' +
    'to its next date, because YNAB otherwise keeps it; the delete is then checked',

  firstDate: `First date as YYYY-MM-DD: in the future and at most ${MAX_YEARS_AHEAD} years ahead`,
  nextDate: `Next date as YYYY-MM-DD: in the future and at most ${MAX_YEARS_AHEAD} years ahead`,
  frequency: 'How often it repeats; never means it happens once',
  createPayee: `${HELP.payee}. For a transfer, pass the transfer_payee_id of the other account`,
  updatePayee: `${HELP.payee}; ${CLEAR_WITH_EMPTY}. For a transfer, pass the transfer_payee_id of the other account`,
  updateCategory: `${HELP.category}; ${CLEAR_WITH_EMPTY}`,
  updateMemo: `${HELP.memo}; ${CLEAR_WITH_EMPTY}`,
} as const;

type ScheduledTransaction = ynab.ScheduledTransactionDetail;

function checkFrequency(value: unknown): ScheduleFrequency {
  if (!(SCHEDULE_FREQUENCIES as readonly unknown[]).includes(value)) {
    throw new YnabCliError(
      `Invalid frequency "${String(value)}". Use one of: ${SCHEDULE_FREQUENCIES.join(', ')}.`,
      400
    );
  }
  return value as ScheduleFrequency;
}

/**
 * Refuse a date YNAB is sure to refuse. Today itself is left to YNAB: whether it still
 * counts as the future depends on a clock this machine cannot see.
 */
function checkScheduleDate(input: string): void {
  const date = parseDate(input);
  const today = todayDate();
  const latest = dayjs(today).add(MAX_YEARS_AHEAD, 'year').format('YYYY-MM-DD');
  if (date < today) {
    throw new YnabCliError(`Date ${date} is in the past. A scheduled transaction needs a future date.`, 400, {
      hint: `Pass a date after ${today} and no later than ${latest}. A transaction that has already happened is recorded with "ynab transactions create".`,
    });
  }
  if (date > latest) {
    throw new YnabCliError(
      `Date ${date} is more than ${MAX_YEARS_AHEAD} years ahead. YNAB accepts scheduled dates up to ${latest}.`,
      400
    );
  }
}

const schedulePath = (id: string): string => `/scheduled_transactions/${encodeURIComponent(id)}`;

export async function listScheduledTransactions(
  o: { budget?: string; active?: boolean } & ListOutputOptions
) {
  validateListOptions(o);
  const result = await client.getScheduledTransactions(o.budget, o.lastKnowledge);
  return shapeList(
    'scheduled_transactions',
    onlyActive(result.scheduled_transactions, o.active),
    result.server_knowledge,
    o
  );
}

export async function viewScheduledTransaction(o: { id: string; budget?: string; fields?: string }) {
  validateListOptions({ fields: o.fields });
  return shapeItem(await client.getScheduledTransaction(o.id, o.budget), o.fields);
}

/** The inputs create and update share. On update, "" clears payee, category, memo and flag color. */
interface ScheduledWriteInput extends SharedWriteInput {
  frequency?: ScheduleFrequency;
  dryRun?: boolean;
}

export interface ScheduledCreateOptions extends ScheduledWriteInput {
  account: string;
  /** The first date */
  date: string;
  amount: number;
  frequency: ScheduleFrequency;
}

export async function createScheduledTransaction(o: ScheduledCreateOptions) {
  const missing = (['account', 'date', 'amount', 'frequency'] as const).filter((key) => o[key] == null);
  if (missing.length > 0) {
    throw new YnabCliError(`Missing required input: ${missing.join(', ')}.`, 400, {
      hint: 'A scheduled transaction needs an account, a first date, an amount and a frequency. Example: ynab scheduled create --account Checking --date <YYYY-MM-DD> --amount -45.00 --frequency monthly',
    });
  }
  const frequency = checkFrequency(o.frequency);
  checkSharedWriteInput(o);
  checkScheduleDate(o.date);

  const fields = await buildSharedWriteFields(o);
  const body: ynab.PostScheduledTransactionWrapper = {
    scheduled_transaction: {
      ...fields,
      // Both were required above, so the shared helper has set them
      account_id: fields.account_id as string,
      date: fields.date as string,
      frequency,
    },
  };

  if (o.dryRun) {
    return dryRunResult([await planRequest('POST', '/scheduled_transactions', body, o.budget)]);
  }

  const created = await client.createScheduledTransaction(body, o.budget);
  // Only a payee given by name can go missing on a create: there is nothing to clear
  const problems =
    fields.payee_name === undefined ? [] : unappliedChanges({ payee_name: fields.payee_name }, created);
  if (problems.length > 0) {
    throw new YnabCliError(
      `YNAB created scheduled transaction ${created.id} but did not apply all of it: ${problems.join('; ')}. Everything else that was passed is saved.`,
      502,
      {
        hint: `Do not create it again: it exists. Set what is missing with "ynab scheduled update ${created.id}"; a payee that already exists can be passed as the payee (ID or exact name) instead of a payee name.`,
      }
    );
  }
  return created;
}

/**
 * The record as the save body that leaves it unchanged. YNAB's PUT replaces the whole
 * record, so every write to an existing schedule starts from this.
 */
function unchangedBody(existing: ScheduledTransaction): ynab.SaveScheduledTransaction {
  return {
    account_id: existing.account_id,
    date: existing.date_next,
    amount: existing.amount,
    payee_id: existing.payee_id,
    category_id: existing.category_id,
    memo: existing.memo,
    flag_color: existing.flag_color,
    frequency: existing.frequency,
  };
}

const isEmpty = (value: unknown): boolean => value === undefined || value === null || value === '';

/**
 * What YNAB answered 200 to but did not do. This endpoint is known to keep the old payee
 * when it does not like how the payee was sent, so the two request shapes that rest on the
 * API documentation alone are checked against the response: a payee given by name, and a
 * value cleared with null.
 */
function unappliedChanges(changes: SharedWriteFields, result: ScheduledTransaction): string[] {
  const problems: string[] = [];
  if (changes.payee_name !== undefined) {
    const got = typeof result.payee_name === 'string' ? result.payee_name : '';
    if (got.trim().toLowerCase() !== changes.payee_name.toLowerCase()) {
      problems.push(`the payee is ${got === '' ? 'missing' : `"${got}"`} instead of "${changes.payee_name}"`);
    }
  } else if (changes.payee_id === null && !isEmpty(result.payee_id)) {
    problems.push('the payee was not cleared');
  }
  if (changes.category_id === null && !isEmpty(result.category_id)) problems.push('the category was not cleared');
  if (changes.memo === null && !isEmpty(result.memo)) problems.push('the memo was not cleared');
  if (changes.flag_color === null && !isEmpty(result.flag_color)) problems.push('the flag color was not cleared');
  return problems;
}

export interface ScheduledUpdateOptions extends ScheduledWriteInput {
  id: string;
}

const UPDATABLE = [
  'account',
  'date',
  'amount',
  'frequency',
  'payee',
  'payeeName',
  'category',
  'memo',
  'flagColor',
] as const;

/** The live lines of a split schedule; the API cannot write them (SaveScheduledTransaction has none). */
const splitLines = (schedule: ScheduledTransaction): number =>
  (schedule.subtransactions ?? []).filter((line) => !line.deleted).length;

export async function updateScheduledTransaction(o: ScheduledUpdateOptions) {
  if (UPDATABLE.every((key) => o[key] === undefined)) {
    throw new YnabCliError('Nothing to update.', 400, {
      hint: 'Pass at least one of --account, --date, --amount, --frequency, --payee, --payee-name, --category, --memo, --flag-color. Example: ynab scheduled update <id> --amount -29.00',
    });
  }
  if (o.frequency !== undefined) checkFrequency(o.frequency);
  checkSharedWriteInput(o);
  if (o.date !== undefined) checkScheduleDate(o.date);

  const existing = await client.getScheduledTransaction(o.id, o.budget);
  if (existing.deleted) {
    throw new YnabCliError(`Scheduled transaction ${o.id} is deleted.`, 404, {
      hint: 'Run "ynab scheduled list" for the scheduled transactions that exist.',
    });
  }
  if (splitLines(existing) > 0) {
    throw new YnabCliError(
      `Scheduled transaction ${o.id} is split into ${splitLines(existing)} lines, and the YNAB API cannot write the lines of a scheduled transaction: an update would remove them.`,
      409,
      { hint: 'Change it in the YNAB app. Nothing was sent.' }
    );
  }

  const changes = await buildSharedWriteFields(o);
  const current = unchangedBody(existing);
  const body: ynab.PutScheduledTransactionWrapper = {
    scheduled_transaction: {
      ...current,
      // A payee name arrives with payee_id: null, without which YNAB keeps the old payee
      ...changes,
      frequency: o.frequency ?? current.frequency,
    },
  };

  if (o.dryRun) {
    return dryRunResult([await planRequest('PUT', schedulePath(o.id), body, o.budget)]);
  }

  const result = await client.updateScheduledTransaction(o.id, body, o.budget);
  const problems = unappliedChanges(changes, result);
  if (problems.length > 0) {
    throw new YnabCliError(
      `YNAB accepted the update of scheduled transaction ${o.id} but did not apply all of it: ${problems.join('; ')}. Everything else that was passed is saved.`,
      502,
      {
        hint: `Run "ynab scheduled view ${o.id}" to see what YNAB stored. Sending the same update again is safe; a payee that already exists can be passed as the payee (ID or exact name) instead of a payee name.`,
      }
    );
  }
  return result;
}

export interface ScheduledDeleteOptions {
  id: string;
  yes?: boolean;
  budget?: string;
  dryRun?: boolean;
}

export async function deleteScheduledTransaction(o: ScheduledDeleteOptions) {
  if (!o.dryRun) requireConfirmation('scheduled transaction', o.yes, 'ynab scheduled delete <id> --yes');

  const existing = await client.getScheduledTransaction(o.id, o.budget);
  if (existing.deleted) {
    throw new YnabCliError(`Scheduled transaction ${o.id} is already deleted.`, 404, {
      hint: 'Run "ynab scheduled list" for the scheduled transactions that exist.',
    });
  }

  // YNAB answers 200 to the delete of a schedule whose first date has passed (one that has
  // already produced transactions) and keeps it. Moving the first date up to the next one
  // makes the delete stick. That PUT would drop the lines of a split schedule, so a split
  // schedule is deleted without it, and the follow-up read says whether that worked.
  const reset: ynab.PutScheduledTransactionWrapper | undefined =
    existing.date_first !== existing.date_next && splitLines(existing) === 0
      ? { scheduled_transaction: unchangedBody(existing) }
      : undefined;

  if (o.dryRun) {
    const requests: PlannedRequest[] = [];
    if (reset) requests.push(await planRequest('PUT', schedulePath(o.id), reset, o.budget));
    requests.push(await planRequest('DELETE', schedulePath(o.id), undefined, o.budget));
    return dryRunResult(requests, { scheduled_transaction: existing });
  }

  if (reset) {
    try {
      await client.updateScheduledTransaction(o.id, reset, o.budget);
    } catch (error) {
      // The caller asked for a delete and passed no date: say which step failed, and that
      // the delete itself was never sent
      const cause = describeError(error);
      const why = cause.detail.replace(/[.!?]$/, '');
      const step = `moving its first date to ${existing.date_next}, which has to come first,`;
      // A 4xx is YNAB saying no. Anything else (a server error, no answer, an answer that
      // cannot be read) leaves it open whether the date was moved
      if (cause.statusCode >= 400 && cause.statusCode < 500) {
        throw new YnabCliError(
          `Scheduled transaction ${o.id} was not deleted: ${step} was refused: ${why}. Nothing changed.`,
          cause.statusCode,
          cause.hint ? { hint: cause.hint } : {}
        );
      }
      throw new YnabCliError(
        `Scheduled transaction ${o.id} was not deleted: ${step} failed: ${why}. The delete was not sent; ` +
          'the first date may already have moved.',
        cause.statusCode,
        { hint: cause.hint ? `${cause.hint} Deleting it again is safe.` : 'Deleting it again is safe.' }
      );
    }
  }
  const moved = reset ? ` Its first date was already moved from ${existing.date_first} to ${existing.date_next}.` : '';

  let deleted: ScheduledTransaction;
  try {
    deleted = await client.deleteScheduledTransaction(o.id, o.budget);
  } catch (error) {
    if (!reset) throw error;
    const cause = describeError(error);
    throw new YnabCliError(
      `Scheduled transaction ${o.id} was not deleted: ${cause.detail.replace(/\.$/, '')}.${moved} Nothing else changed.`,
      cause.statusCode,
      { hint: cause.hint ? `${cause.hint} Deleting it again is safe.` : 'Deleting it again is safe.' }
    );
  }

  // The follow-up read is the only way to tell; if it fails, YNAB's answer to the delete stands
  const after = await client.getScheduledTransaction(o.id, o.budget).catch(() => null);
  if (after && !after.deleted) {
    throw new YnabCliError(
      `YNAB accepted the delete of scheduled transaction ${o.id} but it still exists.${moved}`,
      502,
      {
        hint:
          splitLines(existing) > 0
            ? 'It is a split schedule whose first date has passed, which the API cannot delete without removing its lines first. Delete it in the YNAB app.'
            : 'Deleting it again is safe. If it is still there afterwards, delete it in the YNAB app.',
      }
    );
  }
  return deleted;
}
