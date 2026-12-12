import { Argument, Command, InvalidArgumentError, Option } from 'commander';
import { HTTP_METHODS } from '../lib/api-client.js';
import { withErrorHandling } from '../lib/command-utils.js';
import { JSON_INPUT_HELP, readJsonInput } from '../lib/input.js';
import { rawApi, SYSTEM_HELP } from '../lib/operations/system.js';
import { addExamples, addOptions, budgetOption, dryRunOption } from '../lib/options.js';
import { outputJson } from '../lib/output.js';

export function createApiCommand(): Command {
  const cmd = new Command('api')
    .description(SYSTEM_HELP.api)
    .addArgument(
      new Argument('<method>', SYSTEM_HELP.method).choices(HTTP_METHODS).argParser((value: string) => {
        const method = value.toUpperCase();
        if (!HTTP_METHODS.includes(method)) {
          throw new InvalidArgumentError(`Allowed choices are ${HTTP_METHODS.join(', ')}.`);
        }
        return method;
      })
    )
    .argument('<path>', SYSTEM_HELP.path);
  addOptions(
    cmd,
    new Option('--data <json>', `${SYSTEM_HELP.data}. ${JSON_INPUT_HELP}`),
    budgetOption(),
    dryRunOption()
  );
  addExamples(
    cmd,
    [
      'ynab api GET /user',
      'ynab api GET /plans/{plan_id}/categories --budget "Household"',
      'ynab api POST /plans/{plan_id}/payees --data \'{"payee": {"name": "Corner Cafe"}}\' --dry-run',
      'ynab api PATCH /plans/{plan_id}/transactions --data @updates.json',
    ],
    'Prints YNAB\'s answer unchanged, including its "data" wrapper. A YNAB error is reported like any\n' +
      'other error, on stderr with its exit code.'
  );
  cmd.action(
    withErrorHandling(
      async (method: string, path: string, options: { data?: string; budget?: string; dryRun?: boolean }) => {
        const data = options.data === undefined ? undefined : await readJsonInput(options.data, '--data');
        outputJson(await rawApi({ ...options, method, path, data }));
      }
    )
  );
  return cmd;
}
