import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { YnabCliError } from '../lib/errors.js';
import { parseToolArguments, runTool, toolAnnotations, toolError, toolResult } from './registry.js';
import { TOOLS, createMcpServer, getTool } from './server.js';

async function connect(): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await createMcpServer().connect(serverTransport);
  const mcp = new Client({ name: 'test', version: '0.0.0' });
  await mcp.connect(clientTransport);
  return mcp;
}

describe('MCP server over a real connection', () => {
  it('lists exactly the tools in TOOLS, each with a description, a schema and behaviour hints', async () => {
    const mcp = await connect();
    const { tools } = await mcp.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(TOOLS.map((t) => t.name).sort());
    for (const tool of tools) {
      expect(tool.description?.trim()).not.toBe('');
      expect(tool.inputSchema.type).toBe('object');
      expect(typeof tool.annotations?.readOnlyHint).toBe('boolean');
    }
    await mcp.close();
  });

  it('answers a call with the JSON a CLI command would print', async () => {
    const mcp = await connect();
    const result = await mcp.callTool({ name: 'search_tools', arguments: { query: '^delete_payee$' } });
    const content = result.content as { type: string; text: string }[];
    expect(JSON.parse(content[0].text)).toEqual({
      tools: [{ name: 'delete_payee', description: getTool('delete_payee').description }],
    });
    await mcp.close();
  });
});

describe('MCP arguments are checked as strictly as CLI options', () => {
  const realFetch = globalThis.fetch;
  afterEach(() => {
    globalThis.fetch = realFetch;
  });

  /** Call a tool over a real connection; any request to YNAB fails the test. */
  async function call(name: string, args?: Record<string, unknown>) {
    const fetched = vi.fn(() => {
      throw new Error('a refused call must not reach YNAB');
    });
    globalThis.fetch = fetched as unknown as typeof fetch;
    const mcp = await connect();
    const result = await mcp.callTool(args === undefined ? { name } : { name, arguments: args });
    await mcp.close();
    const text = (result.content as { type: string; text: string }[])[0].text;
    return { isError: result.isError === true, body: JSON.parse(text), fetched };
  }

  it('refuses a parameter the tool does not have, instead of dropping it and writing for real', async () => {
    const { isError, body, fetched } = await call('create_payee', { name: 'Corner Cafe', dry_run: true });
    expect(isError).toBe(true);
    expect(body.error).toEqual({
      name: 'cli_error',
      detail: 'create_payee has no parameter "dry_run".',
      statusCode: 400,
      hint: 'Did you mean "dryRun" instead of "dry_run"? Parameters: name (required), budget, dryRun. Nothing was sent to YNAB.',
    });
    expect(fetched).not.toHaveBeenCalled();
  });

  it('names the current parameter for one an earlier version used', async () => {
    const { body, fetched } = await call('list_transactions', {
      budgetId: '22222222-2222-4222-8222-222222222222',
      sinceDate: '2026-12-01',
      status: 'cleared',
      lastKnowledgeOfServer: 5,
    });
    expect(body.error.statusCode).toBe(400);
    expect(body.error.detail).toBe(
      'list_transactions has no parameters "budgetId", "sinceDate", "status", "lastKnowledgeOfServer".'
    );
    expect(body.error.hint).toContain(
      'Did you mean "budget" instead of "budgetId", "since" instead of "sinceDate", "cleared" instead of "status", ' +
        '"lastKnowledge" instead of "lastKnowledgeOfServer"?'
    );
    expect(fetched).not.toHaveBeenCalled();

    const old = await call('update_transaction', { transactionId: 'x', memo: 'Lunch' });
    expect(old.body.error.detail).toBe('Invalid arguments for update_transaction: no parameter "transactionId"; "id" is required.');
    expect(old.body.error.hint).toContain('Did you mean "id" instead of "transactionId"?');
  });

  it('reports a wrong type, a bad choice and a missing parameter in the usual error shape', async () => {
    const wrongType = await call('create_transaction', { account: 'Checking', amount: '-12.5' });
    expect(wrongType.isError).toBe(true);
    expect(wrongType.body.error).toMatchObject({
      name: 'cli_error',
      statusCode: 400,
      detail: 'Invalid arguments for create_transaction: "amount": Expected number, received string.',
    });

    const badChoice = await call('create_account', { name: 'X', type: 'bogus', balance: 0 });
    expect(badChoice.body.error.detail).toMatch(/^Invalid arguments for create_account: "type": Invalid enum value\. Expected 'checking'/);

    const missing = await call('create_payee', {});
    expect(missing.body.error).toMatchObject({ statusCode: 400, detail: 'Invalid arguments for create_payee: "name" is required.' });
    expect(wrongType.fetched).not.toHaveBeenCalled();
  });

  it('takes a call without an arguments member as a call with none', async () => {
    // Refused by our own check (a JSON error naming the parameter), not by the SDK's
    const { isError, body } = await call('search_tools');
    expect(isError).toBe(true);
    expect(body.error).toMatchObject({ statusCode: 400, detail: 'Invalid arguments for search_tools: "query" is required.' });
    expect(parseToolArguments(getTool('check_auth'), undefined)).toEqual({});
    expect(parseToolArguments(getTool('get_user'), {})).toEqual({});
  });

  it('reports an unknown tool as not found', async () => {
    const { isError, body } = await call('no_such_tool', {});
    expect(isError).toBe(true);
    expect(body.error).toMatchObject({ statusCode: 404, detail: 'No tool is named "no_such_tool".' });
  });

  it('takes a flag color and an HTTP method in any letter case, as the CLI does', () => {
    expect(parseToolArguments(getTool('update_transaction'), { id: 't1', flagColor: 'RED' })).toEqual({ id: 't1', flagColor: 'red' });
    expect(parseToolArguments(getTool('raw_api_call'), { method: 'get', path: '/user' })).toEqual({ method: 'GET', path: '/user' });
    expect(() => parseToolArguments(getTool('update_transaction'), { id: 't1', flagColor: 'pink' })).toThrow('"flagColor"');
  });

  it('refuses an unknown parameter on every tool', () => {
    const accepting = TOOLS.filter((tool) => {
      try {
        parseToolArguments(tool, { noSuchParameter: 1 });
        return true;
      } catch (error) {
        return !(error instanceof YnabCliError && error.statusCode === 400 && error.message.includes('"noSuchParameter"'));
      }
    }).map((tool) => tool.name);
    expect(accepting).toEqual([]);
  });

  it('still shows hosts the plain list of values for a parameter taken in any case', async () => {
    const mcp = await connect();
    const { tools } = await mcp.listTools();
    const properties = (name: string) =>
      (tools.find((t) => t.name === name)?.inputSchema.properties ?? {}) as Record<string, { enum?: string[] }>;
    expect(properties('raw_api_call').method.enum).toEqual(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);
    expect(properties('create_transaction').flagColor.enum).toEqual(['red', 'orange', 'yellow', 'green', 'blue', 'purple']);
    await mcp.close();
  });
});

describe('tool behaviour hints', () => {
  const hints = (name: string) => toolAnnotations(getTool(name));

  it('marks reads read-only', () => {
    expect(hints('list_payees')).toMatchObject({ readOnlyHint: true });
    expect(hints('get_payee')).toMatchObject({ readOnlyHint: true });
  });

  it('marks creates additive and other writes destructive', () => {
    expect(hints('create_payee')).toMatchObject({ readOnlyHint: false, destructiveHint: false, idempotentHint: false });
    expect(hints('update_payee')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
    expect(hints('delete_payee')).toMatchObject({ readOnlyHint: false, destructiveHint: true });
  });

  it('does not call raw API access safe to repeat: a POST sent twice creates two things', () => {
    expect(hints('raw_api_call')).toEqual({
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: true,
    });
  });

  it('never marks a tool that takes dryRun as read-only', () => {
    const wrong = TOOLS.filter((t) => 'dryRun' in t.params && toolAnnotations(t).readOnlyHint).map((t) => t.name);
    expect(wrong).toEqual([]);
  });
});

describe('MCP server', () => {
  it('registers every tool without a name clash', () => {
    expect(() => createMcpServer()).not.toThrow();
    expect(new Set(TOOLS.map((t) => t.name)).size).toBe(TOOLS.length);
  });

  it('search_tools reads the registered tools', async () => {
    const result = (await getTool('search_tools').run({ query: '^list_payees$' })) as { tools: { name: string }[] };
    expect(result.tools.map((t) => t.name)).toEqual(['list_payees']);
  });

  it('search_tools reports a bad pattern as an error, not as a result', async () => {
    const response = await runTool(getTool('search_tools'), { query: '(' });
    expect(response).toMatchObject({ isError: true });
    expect(JSON.parse(response.content[0].text).error).toMatchObject({ name: 'cli_error', statusCode: 400 });
  });
});

describe('MCP results', () => {
  it('converts amounts like the CLI does, unless the tool is raw', () => {
    expect(JSON.parse(toolResult({ amount: -12500 }).content[0].text)).toEqual({ amount: -12.5 });
    expect(JSON.parse(toolResult({ amount: -12500 }, true).content[0].text)).toEqual({ amount: -12500 });
  });

  it('reports errors in the CLI error shape, with status and hint', () => {
    const response = toolError(new YnabCliError('No payee is named "X".', 404, { hint: 'Run "ynab payees list"' }));
    expect(response.isError).toBe(true);
    expect(JSON.parse(response.content[0].text)).toEqual({
      error: { name: 'cli_error', detail: 'No payee is named "X".', statusCode: 404, hint: 'Run "ynab payees list"' },
    });
  });
});
