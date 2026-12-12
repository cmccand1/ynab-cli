import { client, HTTP_METHODS } from '../api-client.js';
import { auth } from '../auth.js';
import { dryRunResult, type HttpMethod } from '../dry-run.js';
import { YnabCliError } from '../errors.js';
import { raw } from '../utils.js';

/** Wording shared by the user, auth and api commands and their MCP tools. */
export const SYSTEM_HELP = {
  userInfo: 'Show the user the access token belongs to ({ id })',
  authGroup: 'Store, check and remove the YNAB access token',
  login:
    'Check a personal access token with YNAB and store it in the OS keychain. The token is stored only ' +
    'after YNAB accepts it, so a wrong token never replaces a working one',
  token: 'Personal access token (from YNAB: Account Settings, Developer Settings)',
  status:
    'Say whether a working access token is configured, where it comes from (keychain or YNAB_API_KEY) ' +
    'and whose it is. Not being logged in is an answer, not an error',
  logout:
    'Remove the token from the OS keychain and forget the default budget. YNAB_API_KEY, if set, still applies',
  api:
    'Send any request to the YNAB API and print the answer as YNAB sends it. Unlike every other command, ' +
    'amounts are milliunits both ways (-21400 is -21.40) and no names are looked up',
  method: `HTTP method: ${HTTP_METHODS.join(', ')}`,
  path:
    'API path after /v1, for example /plans or /plans/{plan_id}/transactions; {plan_id} (or {budget_id}) ' +
    'is replaced by the budget',
  data: 'Request body as YNAB expects it (amounts in milliunits), for POST, PUT and PATCH only',
} as const;

export async function getUserInfo() {
  return client.getUser();
}

export async function authStatus() {
  const status = await client.checkAuthentication();
  return {
    authenticated: status.authenticated,
    credential: 'source' in status ? (status.source ?? null) : null,
    user: status.authenticated && status.user ? { id: status.user.id } : null,
  };
}

export async function login(o: { token: string }) {
  const token = typeof o.token === 'string' ? o.token.trim() : '';
  if (token === '') {
    throw new YnabCliError('The access token cannot be empty.', 400, {
      hint: 'Pass it with --token, or pipe it in: printf %s "$TOKEN" | ynab auth login',
    });
  }
  // Check first: a token YNAB refuses must not replace or remove the one already stored
  const user = await client.verifyToken(token);
  await auth.setAccessToken(token);
  client.clearApi();
  return { authenticated: true, credential: 'keychain' as const, user: { id: user.id } };
}

export async function logout() {
  try {
    const removed = await auth.logout();
    return { logged_out: true, credential_removed: removed };
  } finally {
    // Also after a failure: the token may be gone, and a long-lived process must not go on using it
    client.clearApi();
  }
}

const BODY_METHODS = ['POST', 'PUT', 'PATCH'];

export interface RawApiOptions {
  method: string;
  path: string;
  /** Parsed JSON body */
  data?: unknown;
  budget?: string;
  dryRun?: boolean;
}

/** `ynab api`: the request as given, the answer as received (nothing converted). */
export async function rawApi(o: RawApiOptions) {
  const method = String(o.method ?? '').trim().toUpperCase();
  if (!HTTP_METHODS.includes(method)) {
    throw new YnabCliError(`Unsupported HTTP method "${o.method}". Use one of: ${HTTP_METHODS.join(', ')}.`, 400);
  }
  if (typeof o.path !== 'string' || o.path.trim() === '') {
    throw new YnabCliError('The API path cannot be empty.', 400, { hint: 'Example: ynab api GET /plans' });
  }
  const takesBody = BODY_METHODS.includes(method);
  if (o.data !== undefined && !takesBody) {
    throw new YnabCliError(`A ${method} request has no body, so --data cannot be used with it.`, 400);
  }
  if (o.data === undefined && takesBody) {
    throw new YnabCliError(`A ${method} request needs a body: pass --data.`, 400, {
      hint: `Example: ynab api ${method} /plans/{plan_id}/payees --data '{"payee": {"name": "Corner Cafe"}}'`,
    });
  }
  if (o.data !== undefined && (typeof o.data !== 'object' || o.data === null)) {
    throw new YnabCliError('--data must be a JSON object or array.', 400);
  }

  if (o.dryRun) {
    const path = await client.resolveApiPath(o.path.trim(), o.budget);
    return dryRunResult([{ method: method as HttpMethod, path, ...(o.data !== undefined ? { body: o.data } : {}) }]);
  }
  return raw(await client.rawApiCall(method, o.path.trim(), o.data, o.budget));
}
