import { Command } from 'commander';
import { withErrorHandling } from '../lib/command-utils.js';
import { addExamples } from '../lib/options.js';
import { getUserInfo, SYSTEM_HELP } from '../lib/operations/system.js';
import { outputJson } from '../lib/output.js';

export function createUserCommand(): Command {
  const cmd = new Command('user').description('The YNAB user the access token belongs to');

  const info = cmd.command('info').description(SYSTEM_HELP.userInfo);
  addExamples(info, ['ynab user info']);
  info.action(
    withErrorHandling(async () => {
      outputJson(await getUserInfo());
    })
  );

  return cmd;
}
