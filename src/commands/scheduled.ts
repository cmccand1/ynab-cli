import { Command, Option } from 'commander';
import { withErrorHandling } from '../lib/command-utils.js';
import { addDays, monthRange } from '../lib/dates.js';
import type { ListOutputOptions } from '../lib/list.js';
import {
  SCHEDULED_HELP,
  SCHEDULE_FREQUENCIES,
  createScheduledTransaction,
  deleteScheduledTransaction,
  listScheduledTransactions,
  updateScheduledTransaction,
  viewScheduledTransaction,
  type ScheduleFrequency,
  type ScheduledDeleteOptions,
} from '../lib/operations/scheduled.js';
import { CLEAR_WITH_EMPTY, HELP } from '../lib/option-help.js';
import {
  activeOption,
  addExamples,
  addListOutputOptions,
  addOptions,
  amountOption,
  budgetOption,
  dateOption,
  deprecatedOption,
  dryRunOption,
  fieldsOption,
  flagColorOption,
  pick,
  yesOption,
} from '../lib/options.js';
import { outputJson } from '../lib/output.js';

/** The flags of create and update as Commander hands them over, old spellings included. */
interface WriteFlags {
  account?: string;
  date?: string;
  amount?: number;
  frequency?: ScheduleFrequency;
  payee?: string;
  payeeId?: string;
  payeeName?: string;
  category?: string;
  categoryId?: string;
  memo?: string;
  flagColor?: string;
  budget?: string;
  dryRun?: boolean;
}

function writeInput({ payeeId, categoryId, ...flags }: WriteFlags) {
  return { ...flags, payee: pick(flags.payee, payeeId), category: pick(flags.category, categoryId) };
}

/** The fields of a scheduled transaction: all four basics required on create, everything optional on update. */
function addWriteOptions(command: Command, mode: 'create' | 'update'): Command {
  const update = mode === 'update';
  const clearable = (text: string): string => (update ? `${text}; ${CLEAR_WITH_EMPTY}` : text);
  const basics = [
    new Option('--account <id-or-name>', HELP.account),
    dateOption(update ? SCHEDULED_HELP.nextDate : SCHEDULED_HELP.firstDate),
    amountOption(),
    new Option('--frequency <frequency>', SCHEDULED_HELP.frequency).choices([...SCHEDULE_FREQUENCIES]),
  ];
  if (!update) {
    for (const option of basics) option.makeOptionMandatory();
    // Commander's help does not mark required options, so the usage line names them
    command.usage(`${basics.map((option) => option.flags).join(' ')} [options]`);
  }
  return addOptions(
    command,
    ...basics,
    new Option('--payee <id-or-name>', clearable(HELP.payee)),
    new Option('--payee-name <name>', HELP.payeeName),
    new Option('--category <id-or-name>', clearable(HELP.category)),
    new Option('--memo <memo>', clearable(HELP.memo)),
    flagColorOption(update),
    deprecatedOption('--payee-id <id>', '--payee'),
    deprecatedOption('--category-id <id>', '--category'),
    budgetOption(),
    dryRunOption()
  );
}

export function createScheduledCommand(): Command {
  const cmd = new Command('scheduled').description(
    'List, create, change and delete scheduled (upcoming and repeating) transactions'
  );
  // A schedule's date must be in the future, so the examples use next month, not a fixed date
  const nextMonth = addDays(monthRange('current').until, 1);

  const list = cmd.command('list').description(SCHEDULED_HELP.list);
  addOptions(list, budgetOption(), activeOption());
  addListOutputOptions(list);
  addExamples(list, [
    'ynab scheduled list --fields id,date_next,frequency,amount,payee_name',
    'ynab scheduled list --limit 20',
    'ynab scheduled list --last-knowledge 1234 --active',
  ]);
  list.action(
    withErrorHandling(async (options: { budget?: string; active?: boolean } & ListOutputOptions) => {
      outputJson(await listScheduledTransactions(options));
    })
  );

  const view = cmd.command('view').description(SCHEDULED_HELP.view).argument('<id>', HELP.scheduledId);
  addOptions(view, budgetOption(), fieldsOption());
  addExamples(view, [
    'ynab scheduled view <id>',
    'ynab scheduled view <id> --fields id,date_next,frequency,amount,payee_name',
  ]);
  view.action(
    withErrorHandling(async (id: string, options: { budget?: string; fields?: string }) => {
      outputJson(await viewScheduledTransaction({ ...options, id }));
    })
  );

  const create = addWriteOptions(cmd.command('create').description(SCHEDULED_HELP.create), 'create');
  addExamples(
    create,
    [
      `ynab scheduled create --account Checking --date ${nextMonth} --amount -1200 --frequency monthly --payee Landlord --category Rent`,
      `ynab scheduled create --account <account-id> --date ${nextMonth} --amount -21.48 --frequency yearly --payee-name "Domain Registrar" --memo "Renewal"`,
      `ynab scheduled create --account Checking --date ${nextMonth} --amount 500 --frequency never --payee-name "Tax refund" --dry-run`,
    ],
    SCHEDULED_HELP.createLimits
  );
  create.action(
    withErrorHandling(
      async (options: WriteFlags & { account: string; date: string; amount: number; frequency: ScheduleFrequency }) => {
        outputJson(await createScheduledTransaction(writeInput(options)));
      }
    )
  );

  const update = addWriteOptions(
    cmd.command('update').description(SCHEDULED_HELP.update).argument('<id>', HELP.scheduledId),
    'update'
  );
  addExamples(update, [
    'ynab scheduled update <id> --amount -29.00',
    `ynab scheduled update <id> --date ${nextMonth} --frequency everyOtherMonth --account Savings`,
    'ynab scheduled update <id> --payee "Corner Cafe" --category Dining --dry-run',
    'ynab scheduled update <id> --memo "" --flag-color ""',
  ]);
  update.action(
    withErrorHandling(async (id: string, options: WriteFlags) => {
      outputJson(await updateScheduledTransaction({ ...writeInput(options), id }));
    })
  );

  const del = cmd.command('delete').description(SCHEDULED_HELP.delete).argument('<id>', HELP.scheduledId);
  addOptions(del, budgetOption(), yesOption(), dryRunOption());
  addExamples(del, ['ynab scheduled delete <id> --dry-run', 'ynab scheduled delete <id> --yes']);
  del.action(
    withErrorHandling(async (id: string, options: Omit<ScheduledDeleteOptions, 'id'>) => {
      outputJson(await deleteScheduledTransaction({ ...options, id }));
    })
  );

  return cmd;
}
