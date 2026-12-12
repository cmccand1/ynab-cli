import { Command, type CommanderError, Help, Option } from 'commander';
import { createAccountsCommand } from './commands/accounts.js';
import { createApiCommand } from './commands/api.js';
import { createAuthCommand } from './commands/auth.js';
import { createBudgetsCommand } from './commands/budgets.js';
import { createCategoriesCommand } from './commands/categories.js';
import { createMcpCommand } from './commands/mcp.js';
import { createMoneyMovementsCommand } from './commands/money-movements.js';
import { createMonthsCommand } from './commands/months.js';
import { createPayeesCommand } from './commands/payees.js';
import { createScheduledCommand } from './commands/scheduled.js';
import { createTransactionsCommand } from './commands/transactions.js';
import { createUserCommand } from './commands/user.js';
import { EXIT_CODES } from './lib/errors.js';
import { outputError, setOutputOptions } from './lib/output.js';
import { VERSION } from './lib/version.js';

const CONVENTIONS = `
Conventions (the same for every command):
  Output   One JSON document on stdout. Errors are one JSON document on stderr:
           {"error": {"name", "detail", "statusCode", "hint"}}
  Amounts  Currency units in and out (12.34, negative for an outflow), not YNAB's
           milliunits. Only "ynab api" and --dry-run request bodies show milliunits
  Dates    YYYY-MM-DD. Months: YYYY-MM or "current"
  Names    Budgets, accounts, categories, category groups and payees: ID or exact name
  Lists    --fields and --limit bound the output; --active leaves out deleted, closed
           and hidden rows; --last-knowledge asks for a delta
  Writes   Return what was written. Every write takes --dry-run (the exact requests,
           nothing sent). Deletes need --yes. Nothing prompts
  Clearing On an update, "" clears a value: --memo "" --category "" --flag-color ""
  JSON     Options that take JSON accept inline JSON, @file, or - for stdin
  Budget   --budget, else "ynab budgets set-default", else YNAB_BUDGET_ID
  Exit     0 ok, 2 invalid usage or input, 3 not authenticated, 4 not found,
           5 conflict or failed check, 6 rate limited, 1 anything else (network,
           not supported by the API, YNAB error); "statusCode" in the error says which

Examples:
  ynab auth status
  ynab budgets list --fields id,name
  ynab transactions list --since 2026-01-01 --fields id,date,amount,payee_name
  ynab transactions create --account Checking --amount -12.50 --payee-name "Corner Cafe" --dry-run
  ynab <command> --help`;

const COMPACT_HELP = 'Print JSON on one line instead of indented';

/** Every command below the root: the groups ("accounts") and the commands they hold. */
function commandsBelow(command: Command): Command[] {
  return command.commands.flatMap((child) => [child, ...commandsBelow(child)]);
}

/**
 * --compact is a root option, listed once under "Global Options". It is also taken further
 * along the line ("ynab accounts -c list", "ynab accounts list -c"), where the group or
 * the command itself has to know it.
 */
function acceptCompact(command: Command): void {
  command.addOption(new Option('-c, --compact', COMPACT_HELP).hideHelp());
  // A group, like the root, takes its options only before its subcommand
  if (command.commands.length > 0) command.enablePositionalOptions();
}

/** "ynab transactions create" for the command an error came from. */
function commandPath(command: Command): string {
  const names: string[] = [];
  for (let current: Command | null = command; current; current = current.parent) {
    names.unshift(current.name());
  }
  return names.join(' ');
}

/**
 * Report Commander's own usage errors (missing argument, unknown option, invalid value) in
 * the same JSON shape as every other error, with the --help to read next, and exit 2.
 */
function configureErrors(command: Command): void {
  command.configureHelp({
    showGlobalOptions: true,
    // --version is taken only before the command, so a command's help does not offer it
    visibleGlobalOptions(cmd) {
      return Help.prototype.visibleGlobalOptions.call(this, cmd).filter((option) => option.long !== '--version');
    },
  });
  command.configureOutput({
    // Commander prints the whole help to stderr when a subcommand is missing; the JSON
    // error below replaces it, so stderr holds one JSON document
    writeErr: () => {},
    outputError: (message) =>
      outputError({
        name: 'cli_error',
        detail: message
          .replace(/^error: /, '')
          .trim()
          .replace(/\s*\n\s*/g, ' '),
        statusCode: 400,
        hint: `Run "${commandPath(command)} --help" for usage and examples.`,
      }),
  });
  command.exitOverride((error: CommanderError) => {
    // Commander stops with commander.help both when "help [command]" has printed the help
    // (exit code 0) and when a group was run without a subcommand, or "help" was asked for
    // a command that does not exist. Only the second kind is an error
    if (error.code === 'commander.help' && error.exitCode !== 0) {
      const subcommands = command.commands.map((c) => c.name()).filter((name) => name !== 'help');
      // After "help" Commander reads every word as a command name, options included:
      // "help --compact accounts" is help for accounts, and "help -c" is plain help
      const afterHelp = command.args[0] === 'help' ? command.args.slice(1) : [];
      const asked = afterHelp.find((arg) => !arg.startsWith('-'));
      const target = asked === undefined ? (afterHelp.length > 0 ? command : undefined) : command.commands.find((c) => c.name() === asked);
      if (target) {
        target.outputHelp();
        process.exit(EXIT_CODES.success);
      }
      outputError({
        name: 'cli_error',
        detail: asked
          ? `"${commandPath(command)}" has no command "${asked}". Commands: ${subcommands.join(', ')}.`
          : `"${commandPath(command)}" needs a subcommand: ${subcommands.join(', ')}.`,
        statusCode: 400,
        hint: `Run "${commandPath(command)} --help" for usage and examples.`,
      });
    }
    // --help and --version exit 0; everything else Commander stops for is a usage error
    process.exit(error.exitCode === 0 ? EXIT_CODES.success : EXIT_CODES.usage);
  });
  command.commands.forEach(configureErrors);
}

export function createProgram(): Command {
  const program = new Command();

  program
    .name('ynab')
    .description('Command-line interface for You Need a Budget (YNAB), built for scripts and coding agents')
    .version(VERSION)
    .option('-c, --compact', COMPACT_HELP)
    // Root options count only before the command. Without this, Commander looks for them
    // in the whole command line, and a value that merely starts like one is taken apart:
    // --memo "-check 1042" lost its "c", and --payee-name "-Venmo" printed the version
    .enablePositionalOptions()
    .hook('preAction', (_root, actionCommand) => {
      // Wherever it was written: before the group, before the command or after it
      let compact = false;
      for (let command: Command | null = actionCommand; command; command = command.parent) {
        if (command.opts().compact) compact = true;
      }
      setOutputOptions({ compact });
    })
    .addHelpText('after', CONVENTIONS);

  program.addCommand(createAuthCommand());
  program.addCommand(createUserCommand());
  program.addCommand(createBudgetsCommand());
  program.addCommand(createAccountsCommand());
  program.addCommand(createCategoriesCommand());
  program.addCommand(createTransactionsCommand());
  program.addCommand(createScheduledCommand());
  program.addCommand(createPayeesCommand());
  program.addCommand(createMonthsCommand());
  program.addCommand(createMoneyMovementsCommand());
  program.addCommand(createApiCommand());
  program.addCommand(createMcpCommand());

  commandsBelow(program).forEach(acceptCompact);
  configureErrors(program);
  return program;
}
