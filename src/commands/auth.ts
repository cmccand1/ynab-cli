import { Command, Option } from 'commander';
import { createInterface } from 'node:readline';
import { withErrorHandling } from '../lib/command-utils.js';
import { readInputText } from '../lib/input.js';
import { addExamples, addOptions } from '../lib/options.js';
import { authStatus, login, logout, SYSTEM_HELP } from '../lib/operations/system.js';
import { outputJson } from '../lib/output.js';

/** The one prompt in the CLI, and only for a person at a terminal. */
function promptForToken(): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr });
    // Ctrl+D closes the prompt without an answer. That is an empty token (a 400), not a
    // promise that never settles and a process that exits 0 having done nothing
    rl.once('close', () => resolve(''));
    rl.question('YNAB personal access token: ', (answer) => {
      resolve(answer);
      rl.close();
    });
  });
}

async function readToken(flag: string | undefined): Promise<string> {
  if (flag !== undefined) return flag;
  if (!process.stdin.isTTY) return readInputText('-', 'stdin');
  return promptForToken();
}

export function createAuthCommand(): Command {
  const cmd = new Command('auth').description(SYSTEM_HELP.authGroup);

  const loginCmd = cmd.command('login').description(SYSTEM_HELP.login);
  addOptions(loginCmd, new Option('-t, --token <token>', SYSTEM_HELP.token));
  addExamples(
    loginCmd,
    ['ynab auth login --token "$YNAB_TOKEN"', 'printf %s "$YNAB_TOKEN" | ynab auth login', 'ynab auth login'],
    'Agents and scripts pass --token or pipe the token on stdin. Only a person at a terminal is\n' +
      'asked for it. Returns { authenticated: true, credential: "keychain", user: { id } }.'
  );
  loginCmd.action(
    withErrorHandling(async (options: { token?: string }) => {
      outputJson(await login({ token: await readToken(options.token) }));
    })
  );

  const status = cmd.command('status').description(SYSTEM_HELP.status);
  addExamples(
    status,
    ['ynab auth status'],
    'Returns { authenticated, credential, user }: credential is "keychain", "environment" or null, and\n' +
      'user is { id } or null. Exits 0 whether or not a token works; read "authenticated".'
  );
  status.action(
    withErrorHandling(async () => {
      outputJson(await authStatus());
    })
  );

  const logoutCmd = cmd.command('logout').description(SYSTEM_HELP.logout);
  addExamples(
    logoutCmd,
    ['ynab auth logout'],
    'Returns { logged_out: true, credential_removed }: whether a keychain token was there to remove.'
  );
  logoutCmd.action(
    withErrorHandling(async () => {
      outputJson(await logout());
    })
  );

  return cmd;
}
