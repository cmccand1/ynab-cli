import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { describe, expect, it } from 'vitest';
import { YnabCliError } from '../lib/errors.js';
import { runTool, toolAnnotations, toolError, toolResult } from './registry.js';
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
