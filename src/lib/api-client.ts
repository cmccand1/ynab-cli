import * as ynab from 'ynab';
import { config } from './config.js';
import { NETWORK_HINT, YnabCliError, sanitizeApiError } from './errors.js';
import { auth, type ResolvedCredential } from './auth.js';
import { parseTypeFilter } from './utils.js';

function isUnauthorizedError(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) {
    return false;
  }

  const apiError = (error as { error?: unknown }).error;
  if (typeof apiError !== 'object' || apiError === null) {
    return false;
  }

  const { id, name } = apiError as { id?: unknown; name?: unknown };
  return id === '401' && name === 'unauthorized';
}

const DEFAULT_API_URL = 'https://api.ynab.com/v1';
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The API base URL. YNAB_API_URL overrides it, for tests against a local stand-in server. */
export function apiBaseUrl(): string {
  return (process.env.YNAB_API_URL || DEFAULT_API_URL).replace(/\/+$/, '');
}

/**
 * The one fetch every request goes through, from the SDK and from rawApiCall alike, so the
 * failures the API itself cannot describe are reported the same way everywhere:
 * no connection is a network_error, and a non-2xx answer that is not YNAB's JSON error
 * (a proxy or maintenance page) becomes an api_error carrying the real HTTP status.
 */
async function ynabFetch(input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]): Promise<Response> {
  let response: Response;
  try {
    response = await globalThis.fetch(input, init);
  } catch (error) {
    const reason = error instanceof Error && error.message ? `: ${error.message}` : '';
    throw new YnabCliError(`Could not reach the YNAB API${reason}`, 503, { hint: NETWORK_HINT, name: 'network_error' });
  }
  if (response.ok) return response;

  const text = await response.text();
  let apiError: unknown;
  try {
    apiError = (JSON.parse(text) as { error?: unknown } | null)?.error;
  } catch {
    apiError = undefined;
  }
  if (typeof apiError !== 'object' || apiError === null) {
    const snippet = text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200);
    apiError = {
      id: String(response.status),
      name: 'api_error',
      detail: `HTTP ${response.status} ${response.statusText}`.trim() + (snippet ? `: ${snippet}` : ''),
    };
  }
  // The shape the SDK throws for an API error, so every caller handles one kind
  const described = sanitizeApiError(apiError);
  // YNAB's error id is the HTTP status. An error object from something in between (a
  // gateway, a proxy) has none, and then the status of the response says what happened
  const id = Number.parseInt(String(described.id ?? ''), 10);
  if (!(id >= 400 && id <= 599)) described.id = String(response.status);
  throw { error: described };
}

function newApi(token: string): ynab.API {
  const api = process.env.YNAB_API_URL ? new ynab.API(token, apiBaseUrl()) : new ynab.API(token);
  // The SDK takes no fetch in its constructor; its request code reads it from this object.
  // If a future SDK moves it, requests still work through the SDK's own fetch.
  const settings = (api as unknown as { _configuration?: { configuration?: { fetchApi?: typeof ynabFetch } } })
    ._configuration?.configuration;
  if (settings) settings.fetchApi = ynabFetch;
  return api;
}

/**
 * An empty ID would turn a request for one item into a request for the whole collection
 * (/transactions/ instead of /transactions/<id>), so refuse it before any request.
 */
function requireId(value: string, what: string): void {
  if (typeof value !== 'string' || value.trim() === '') {
    throw new YnabCliError(`${what} cannot be empty.`, 400);
  }
}

export interface TransactionListParams {
  budgetId?: string;
  sinceDate?: string;
  untilDate?: string;
  type?: string;
  lastKnowledgeOfServer?: number;
}

export class YnabClient {
  private api: ynab.API | null = null;
  private apiToken: string | null = null;
  private envVarWarningShown = false;
  private budgetIdsByName = new Map<string, Promise<string>>();

  clearApi(): void {
    this.api = null;
    this.apiToken = null;
    this.envVarWarningShown = false;
    this.budgetIdsByName.clear();
  }

  private getApiForCredential(credential: ResolvedCredential): ynab.API {
    if (this.api && this.apiToken === credential.token) {
      return this.api;
    }

    // A note for a person at a terminal only: scripts and agents read stderr as JSON
    if (credential.source === 'environment' && !this.envVarWarningShown && process.stderr.isTTY) {
      console.warn(
        '\x1b[33mWarning: using the YNAB_API_KEY environment variable.\n' +
          'Environment variables may be visible to other processes.\n' +
          'To store the token in the OS keychain instead, run: ynab auth login\x1b[0m\n'
      );
      this.envVarWarningShown = true;
    }

    this.api = newApi(credential.token);
    this.apiToken = credential.token;
    return this.api;
  }

  /**
   * Ask YNAB whether a token works, without storing or caching it. Returns the user it
   * belongs to; throws YNAB's 401 when the token is rejected.
   */
  async verifyToken(token: string) {
    const response = await newApi(token).user.getUser();
    return response.data.user;
  }

  private async resolveApi(): Promise<{ api: ynab.API; credential: ResolvedCredential }> {
    const credential = await auth.resolveCredential();
    if (!credential) {
      this.clearApi();
      throw new YnabCliError('Not authenticated: no YNAB access token is configured.', 401, {
        hint: 'Run "ynab auth login", or set YNAB_API_KEY to a personal access token.',
      });
    }

    return { api: this.getApiForCredential(credential), credential };
  }

  async getApi(): Promise<ynab.API> {
    return (await this.resolveApi()).api;
  }

  /**
   * Resolve the budget to use. An explicit value is a budget ID, "last-used", or a budget
   * name (looked up once and cached). Without one: the default set with
   * "ynab budgets set-default", then the YNAB_BUDGET_ID environment variable.
   */
  async getBudgetId(budgetIdOrName?: string): Promise<string> {
    const explicit = budgetIdOrName?.trim();
    if (budgetIdOrName !== undefined && explicit === '') {
      throw new YnabCliError('Budget cannot be empty.', 400, {
        hint: 'Pass a budget ID or name, or leave it out to use the default budget.',
      });
    }
    if (explicit && explicit !== 'default') {
      if (UUID_PATTERN.test(explicit) || explicit === 'last-used') return explicit;
      return this.resolveBudgetName(explicit);
    }

    const budgetId = config.getDefaultBudget() || process.env.YNAB_BUDGET_ID;
    if (!budgetId) {
      throw new YnabCliError('No budget specified and no default budget is set.', 400, {
        hint: 'Pass --budget <id-or-name>, run "ynab budgets set-default <id>" (IDs: "ynab budgets list"), or set YNAB_BUDGET_ID.',
      });
    }

    return budgetId;
  }

  /**
   * One lookup per name, shared by everyone who asks while it is under way: a command that
   * resolves an account, a category and a payee at once reads the budget list once.
   */
  private resolveBudgetName(name: string): Promise<string> {
    let lookup = this.budgetIdsByName.get(name);
    if (!lookup) {
      lookup = this.lookUpBudgetName(name);
      this.budgetIdsByName.set(name, lookup);
      // A lookup that failed is not remembered
      lookup.catch(() => this.budgetIdsByName.delete(name));
    }
    return lookup;
  }

  private async lookUpBudgetName(name: string): Promise<string> {
    const { budgets } = await this.getBudgets();
    // As for every other name: outer spaces count on neither side (the given name is trimmed)
    const exact = budgets.filter((b) => b.name.trim() === name);
    const matches =
      exact.length > 0 ? exact : budgets.filter((b) => b.name.trim().toLowerCase() === name.toLowerCase());
    if (matches.length === 0) {
      throw new YnabCliError(`No budget is named "${name}".`, 404, {
        hint: 'Run "ynab budgets list" for budget names and IDs.',
      });
    }
    if (matches.length > 1) {
      throw new YnabCliError(
        `${matches.length} budgets are named "${name}": ${matches.map((b) => b.id).join(', ')}. Pass the ID instead.`,
        409
      );
    }
    return matches[0].id;
  }

  async getUser() {
    const api = await this.getApi();
    const response = await api.user.getUser();
    return response.data.user;
  }

  async checkAuthentication() {
    const credential = await auth.resolveCredential();
    if (!credential) {
      this.clearApi();
      return { authenticated: false, credentialPresent: false } as const;
    }

    try {
      const api = this.getApiForCredential(credential);
      const response = await api.user.getUser();
      return {
        authenticated: true,
        credentialPresent: true,
        source: credential.source,
        user: response.data.user,
      } as const;
    } catch (error) {
      if (isUnauthorizedError(error)) {
        return { authenticated: false, credentialPresent: true, source: credential.source } as const;
      }
      throw error;
    }
  }

  async getBudgets(includeAccounts = false) {
    const api = await this.getApi();
    const response = await api.plans.getPlans(includeAccounts);
    return {
      budgets: response.data.plans,
      default_budget: response.data.default_plan ?? null,
    };
  }

  async getBudget(budgetId?: string, lastKnowledgeOfServer?: number) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.plans.getPlanById(id, lastKnowledgeOfServer);
    return {
      budget: response.data.plan,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getBudgetSettings(budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.plans.getPlanSettingsById(id);
    return response.data.settings;
  }

  async getAccounts(budgetId?: string, lastKnowledgeOfServer?: number) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.accounts.getAccounts(id, lastKnowledgeOfServer);
    return {
      accounts: response.data.accounts,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getAccount(accountId: string, budgetId?: string) {
    requireId(accountId, 'Account ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.accounts.getAccountById(id, accountId);
    return response.data.account;
  }

  async createAccount(data: ynab.PostAccountWrapper, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.accounts.createAccount(id, data);
    return response.data.account;
  }

  async getCategories(budgetId?: string, lastKnowledgeOfServer?: number) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.categories.getCategories(id, lastKnowledgeOfServer);
    return {
      category_groups: response.data.category_groups,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getCategory(categoryId: string, budgetId?: string) {
    requireId(categoryId, 'Category ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.categories.getCategoryById(id, categoryId);
    return response.data.category;
  }

  /** A category as it stood in one budget month (budgeted, activity, balance for that month). */
  async getMonthCategory(month: string, categoryId: string, budgetId?: string) {
    requireId(categoryId, 'Category ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.categories.getMonthCategoryById(id, month, categoryId);
    return response.data.category;
  }

  async updateMonthCategory(
    month: string,
    categoryId: string,
    data: ynab.PatchMonthCategoryWrapper,
    budgetId?: string
  ) {
    requireId(categoryId, 'Category ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.categories.updateMonthCategory(id, month, categoryId, data);
    return response.data.category;
  }

  async createCategory(data: ynab.PostCategoryWrapper, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.categories.createCategory(id, data);
    return response.data.category;
  }

  async createCategoryGroup(data: ynab.PostCategoryGroupWrapper, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.categories.createCategoryGroup(id, data);
    return response.data.category_group;
  }

  async updateCategoryGroup(categoryGroupId: string, data: ynab.PatchCategoryGroupWrapper, budgetId?: string) {
    requireId(categoryGroupId, 'Category group ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.categories.updateCategoryGroup(id, categoryGroupId, data);
    return response.data.category_group;
  }

  async updateCategory(categoryId: string, data: ynab.PatchCategoryWrapper, budgetId?: string) {
    requireId(categoryId, 'Category ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.categories.updateCategory(id, categoryId, data);
    return response.data.category;
  }

  async getPayees(budgetId?: string, lastKnowledgeOfServer?: number) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.payees.getPayees(id, lastKnowledgeOfServer);
    return {
      payees: response.data.payees,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getPayee(payeeId: string, budgetId?: string) {
    requireId(payeeId, 'Payee ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.payees.getPayeeById(id, payeeId);
    return response.data.payee;
  }

  async updatePayee(payeeId: string, data: ynab.PatchPayeeWrapper, budgetId?: string) {
    requireId(payeeId, 'Payee ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.payees.updatePayee(id, payeeId, data);
    return response.data.payee;
  }

  async createPayee(data: ynab.PostPayeeWrapper, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.payees.createPayee(id, data);
    return response.data.payee;
  }

  /** Delete a payee. Its transactions move to replacementPayeeId, or lose their payee without one. */
  async deletePayee(payeeId: string, replacementPayeeId?: string, budgetId?: string) {
    requireId(payeeId, 'Payee ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.payees.deletePayee(id, payeeId, replacementPayeeId);
    return response.data.payee;
  }

  async getPayeeLocations(budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.payeeLocations.getPayeeLocations(id);
    return response.data.payee_locations;
  }

  async getPayeeLocation(payeeLocationId: string, budgetId?: string) {
    requireId(payeeLocationId, 'Payee location ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.payeeLocations.getPayeeLocationById(id, payeeLocationId);
    return response.data.payee_location;
  }

  async getPayeeLocationsByPayee(payeeId: string, budgetId?: string) {
    requireId(payeeId, 'Payee ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.payeeLocations.getPayeeLocationsByPayee(id, payeeId);
    return response.data.payee_locations;
  }

  /** Money moved between categories; for one month when `month` is given. */
  async getMoneyMovements(month?: string, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = month
      ? await api.money_movements.getMoneyMovementsByMonth(id, month)
      : await api.money_movements.getMoneyMovements(id);
    return {
      money_movements: response.data.money_movements,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getMoneyMovementGroups(month?: string, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = month
      ? await api.money_movements.getMoneyMovementGroupsByMonth(id, month)
      : await api.money_movements.getMoneyMovementGroups(id);
    return {
      money_movement_groups: response.data.money_movement_groups,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getBudgetMonths(budgetId?: string, lastKnowledgeOfServer?: number) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.months.getPlanMonths(id, lastKnowledgeOfServer);
    return {
      months: response.data.months,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getBudgetMonth(month: string, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.months.getPlanMonth(id, month);
    return response.data.month;
  }

  async getTransactions(params: TransactionListParams = {}) {
    const type = parseTypeFilter(params.type);
    const api = await this.getApi();
    const id = await this.getBudgetId(params.budgetId);
    const response = await api.transactions.getTransactions(
      id,
      params.sinceDate,
      params.untilDate, // added in ynab SDK 5, between sinceDate and type
      type,
      params.lastKnowledgeOfServer
    );
    return {
      transactions: response.data.transactions,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getTransactionsByAccount(
    accountId: string,
    params: TransactionListParams
  ) {
    requireId(accountId, 'Account ID');
    const type = parseTypeFilter(params.type);
    const api = await this.getApi();
    const id = await this.getBudgetId(params.budgetId);
    const response = await api.transactions.getTransactionsByAccount(
      id,
      accountId,
      params.sinceDate,
      params.untilDate, // added in ynab SDK 5, between sinceDate and type
      type,
      params.lastKnowledgeOfServer
    );
    return {
      transactions: response.data.transactions,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getTransactionsByCategory(
    categoryId: string,
    params: TransactionListParams
  ) {
    requireId(categoryId, 'Category ID');
    const type = parseTypeFilter(params.type);
    const api = await this.getApi();
    const id = await this.getBudgetId(params.budgetId);
    const response = await api.transactions.getTransactionsByCategory(
      id,
      categoryId,
      params.sinceDate,
      params.untilDate, // added in ynab SDK 5, between sinceDate and type
      type,
      params.lastKnowledgeOfServer
    );
    return {
      transactions: response.data.transactions,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getTransactionsByPayee(
    payeeId: string,
    params: TransactionListParams
  ) {
    requireId(payeeId, 'Payee ID');
    const type = parseTypeFilter(params.type);
    const api = await this.getApi();
    const id = await this.getBudgetId(params.budgetId);
    const response = await api.transactions.getTransactionsByPayee(
      id,
      payeeId,
      params.sinceDate,
      params.untilDate, // added in ynab SDK 5, between sinceDate and type
      type,
      params.lastKnowledgeOfServer
    );
    return {
      transactions: response.data.transactions,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getTransactionsByMonth(month: string, params: TransactionListParams = {}) {
    const type = parseTypeFilter(params.type);
    const api = await this.getApi();
    const id = await this.getBudgetId(params.budgetId);
    const response = await api.transactions.getTransactionsByMonth(
      id,
      month,
      params.sinceDate,
      params.untilDate,
      type,
      params.lastKnowledgeOfServer
    );
    return {
      transactions: response.data.transactions,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getTransaction(transactionId: string, budgetId?: string) {
    requireId(transactionId, 'Transaction ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.transactions.getTransactionById(id, transactionId);
    return response.data.transaction;
  }

  async createTransaction(transactionData: ynab.PostTransactionsWrapper, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.transactions.createTransaction(id, transactionData);
    return response.data.transaction;
  }

  async createTransactions(transactions: ynab.PostTransactionsWrapper, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.transactions.createTransaction(id, transactions);
    return {
      transaction_ids: response.data.transaction_ids,
      duplicate_import_ids: response.data.duplicate_import_ids ?? [],
      transactions: response.data.transactions ?? [],
      server_knowledge: response.data.server_knowledge,
    };
  }

  async updateTransaction(
    transactionId: string,
    transactionData: ynab.PutTransactionWrapper,
    budgetId?: string
  ) {
    requireId(transactionId, 'Transaction ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.transactions.updateTransaction(id, transactionId, transactionData);
    return response.data.transaction;
  }

  async updateTransactions(
    transactions: ynab.PatchTransactionsWrapper,
    budgetId?: string
  ) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.transactions.updateTransactions(id, transactions);
    return {
      transactions: response.data.transactions,
      transaction_ids: response.data.transaction_ids,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async deleteTransaction(transactionId: string, budgetId?: string) {
    requireId(transactionId, 'Transaction ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.transactions.deleteTransaction(id, transactionId);
    return response.data.transaction;
  }

  async getScheduledTransactions(budgetId?: string, lastKnowledgeOfServer?: number) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.scheduledTransactions.getScheduledTransactions(
      id,
      lastKnowledgeOfServer
    );
    return {
      scheduled_transactions: response.data.scheduled_transactions,
      server_knowledge: response.data.server_knowledge,
    };
  }

  async getScheduledTransaction(scheduledTransactionId: string, budgetId?: string) {
    requireId(scheduledTransactionId, 'Scheduled transaction ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.scheduledTransactions.getScheduledTransactionById(
      id,
      scheduledTransactionId
    );
    return response.data.scheduled_transaction;
  }

  async deleteScheduledTransaction(scheduledTransactionId: string, budgetId?: string) {
    requireId(scheduledTransactionId, 'Scheduled transaction ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.scheduledTransactions.deleteScheduledTransaction(
      id,
      scheduledTransactionId
    );
    return response.data.scheduled_transaction;
  }

  async createScheduledTransaction(data: ynab.PostScheduledTransactionWrapper, budgetId?: string) {
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.scheduledTransactions.createScheduledTransaction(id, data);
    return response.data.scheduled_transaction;
  }

  async updateScheduledTransaction(
    scheduledTransactionId: string,
    data: ynab.PutScheduledTransactionWrapper,
    budgetId?: string
  ) {
    requireId(scheduledTransactionId, 'Scheduled transaction ID');
    const api = await this.getApi();
    const id = await this.getBudgetId(budgetId);
    const response = await api.scheduledTransactions.updateScheduledTransaction(
      id,
      scheduledTransactionId,
      data
    );
    return response.data.scheduled_transaction;
  }

  /**
   * Send a request straight to the YNAB API. Nothing is converted: amounts go in and come
   * back in milliunits. `{plan_id}` (or `{budget_id}`) in the path is replaced with the budget ID.
   */
  async rawApiCall(method: string, path: string, data?: unknown, budgetId?: string) {
    const httpMethod = method.toUpperCase();
    if (!HTTP_METHODS.includes(httpMethod)) {
      throw new YnabCliError(`Unsupported HTTP method "${method}". Use one of: ${HTTP_METHODS.join(', ')}.`, 400);
    }

    const { credential } = await this.resolveApi();
    const fullPath = await this.resolveApiPath(path, budgetId);
    const hasBody = ['POST', 'PUT', 'PATCH'].includes(httpMethod) && data !== undefined;

    const response = await ynabFetch(`${apiBaseUrl()}${fullPath}`, {
      method: httpMethod,
      headers: {
        Authorization: `Bearer ${credential.token}`,
        Accept: 'application/json',
        ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(hasBody ? { body: JSON.stringify(data) } : {}),
    });

    const text = await response.text();
    if (text === '') return null;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      throw new YnabCliError(`YNAB answered with something that is not JSON (HTTP ${response.status}).`, 502, {
        name: 'api_error',
      });
    }
  }

  /** Normalize a raw API path: leading slash, and the budget placeholder filled in. */
  async resolveApiPath(path: string, budgetId?: string): Promise<string> {
    let fullPath = path.startsWith('/') ? path : `/${path}`;
    if (fullPath.startsWith('/v1/')) fullPath = fullPath.slice(3);
    if (fullPath.includes('{budget_id}') || fullPath.includes('{plan_id}')) {
      const id = await this.getBudgetId(budgetId);
      fullPath = fullPath.replaceAll('{budget_id}', id).replaceAll('{plan_id}', id);
    }
    return fullPath;
  }
}

export const HTTP_METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'];

export const client = new YnabClient();
