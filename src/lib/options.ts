import { type Command, InvalidArgumentError, Option } from 'commander';
import {
  parseBooleanOption,
  parseIntegerOption,
  parseNumberOption,
  parsePositiveIntegerOption,
} from './command-utils.js';
import { CLEAR_WITH_EMPTY, HELP } from './option-help.js';
import { CLEARED_STATUSES, FLAG_COLORS, TRANSACTION_TYPES } from './utils.js';

/**
 * Option builders. Every command takes its shared options from here, so a flag has the same
 * name, value, parser and help text wherever it appears. Add new shared flags here, not inline.
 */

export const budgetOption = (): Option => new Option('-b, --budget <id-or-name>', HELP.budget);

export const fieldsOption = (): Option => new Option('--fields <fields>', HELP.fields);

/** `--limit <n>`; `withDelta` for a list that also takes --last-knowledge, which excludes it. */
export const limitOption = (withDelta = false): Option =>
  new Option('--limit <n>', withDelta ? `${HELP.limit}. ${HELP.limitNotInDelta}` : HELP.limit).argParser(
    parsePositiveIntegerOption
  );

export const lastKnowledgeOption = (): Option =>
  new Option('--last-knowledge <n>', HELP.lastKnowledge).argParser(parseIntegerOption);

export const dryRunOption = (): Option => new Option('--dry-run', HELP.dryRun);

export const activeOption = (): Option => new Option('--active', HELP.active);

/** Deletes never prompt; they require this flag (or --dry-run). */
export const yesOption = (): Option =>
  new Option('-y, --yes', 'Confirm the delete (required unless --dry-run; nothing ever prompts)');

export const amountOption = (description: string = HELP.amount, flags = '--amount <amount>'): Option =>
  new Option(flags, description).argParser(parseNumberOption);

export const dateOption = (description: string = HELP.date, flags = '--date <date>'): Option =>
  new Option(flags, description);

/** `--approved [true|false]`: the bare flag means true, on writes and on filters alike. */
export const approvedOption = (description: string = HELP.approved): Option =>
  new Option('--approved [true|false]', description).argParser(parseBooleanOption);

/** `--cleared <status>` for writes: one status. */
export const clearedOption = (): Option =>
  new Option('--cleared <status>', HELP.cleared).choices([...CLEARED_STATUSES]);

export function parseFlagColorOption(value: string): string {
  const normalized = value.trim().toLowerCase();
  if (normalized !== '' && !(FLAG_COLORS as readonly string[]).includes(normalized)) {
    throw new InvalidArgumentError(`Must be one of: ${FLAG_COLORS.join(', ')} (or "" to clear).`);
  }
  return normalized;
}

/** `--flag-color <color>`; with clearable, "" removes the flag. */
export const flagColorOption = (clearable = false): Option =>
  new Option('--flag-color <color>', clearable ? `${HELP.flagColor}; ${CLEAR_WITH_EMPTY}` : HELP.flagColor).argParser(
    parseFlagColorOption
  );

/** An old spelling kept working but left out of --help. Read it with `pick()`. */
export const deprecatedOption = (flags: string, replacement: string): Option =>
  new Option(flags, `Deprecated: use ${replacement}`).hideHelp();

/** The first defined value among an option and its deprecated spellings. */
export function pick<T>(...values: (T | undefined)[]): T | undefined {
  return values.find((value) => value !== undefined);
}

export function addOptions(command: Command, ...options: Option[]): Command {
  for (const option of options) command.addOption(option);
  return command;
}

export interface TransactionFilterFlags {
  /** Filters to leave out because the command already fixes them */
  omit?: ('account' | 'category' | 'payee' | 'month' | 'type' | 'approved')[];
}

/**
 * The filters every command that lists or aggregates transactions takes:
 * --account, --category, --payee, --month, --since, --until, --type, --approved,
 * --cleared, --min-amount, --max-amount.
 */
export function addTransactionFilterOptions(command: Command, flags: TransactionFilterFlags = {}): Command {
  const omit = flags.omit ?? [];
  if (!omit.includes('account')) command.addOption(new Option('--account <id-or-name>', HELP.filterAccount));
  if (!omit.includes('category')) command.addOption(new Option('--category <id-or-name>', HELP.filterCategory));
  if (!omit.includes('payee')) command.addOption(new Option('--payee <id-or-name>', HELP.filterPayee));
  if (!omit.includes('month')) command.addOption(new Option('--month <month>', HELP.filterMonth));
  addOptions(command, new Option('--since <date>', HELP.since), new Option('--until <date>', HELP.until));
  if (!omit.includes('type')) command.addOption(new Option('--type <type>', HELP.type).choices([...TRANSACTION_TYPES]));
  if (!omit.includes('approved')) command.addOption(approvedOption(HELP.filterApproved));
  return addOptions(
    command,
    new Option('--cleared <statuses>', HELP.filterCleared),
    deprecatedOption('--status <statuses>', '--cleared'),
    amountOption(HELP.minAmount, '--min-amount <amount>'),
    amountOption(HELP.maxAmount, '--max-amount <amount>')
  );
}

/** --fields, --limit and (where the endpoint supports deltas) --last-knowledge. */
export function addListOutputOptions(command: Command, flags: { lastKnowledge?: boolean } = {}): Command {
  const withDelta = flags.lastKnowledge !== false;
  addOptions(command, fieldsOption(), limitOption(withDelta));
  if (withDelta) command.addOption(lastKnowledgeOption());
  return command;
}

/**
 * Every command ends its --help with realistic invocations. Pass the lines without the
 * leading indent; an optional note (limits, units, what the command will not do) goes first.
 */
export function addExamples(command: Command, examples: string[], note?: string): Command {
  const parts: string[] = [];
  if (note) parts.push(note.trim());
  parts.push(`Examples:\n${examples.map((line) => `  ${line}`).join('\n')}`);
  return command.addHelpText('after', `\n${parts.join('\n\n')}`);
}
