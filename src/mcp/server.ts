import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod/v3';
import { YnabCliError } from '../lib/errors.js';
import { VERSION } from '../lib/version.js';
import { runTool, toolAnnotations, toolError, type ToolAnnotations, type ToolDefinition } from './registry.js';
import { accountTools } from './tools/accounts.js';
import { budgetTools } from './tools/budgets.js';
import { categoryTools } from './tools/categories.js';
import { monthTools } from './tools/months.js';
import { payeeTools } from './tools/payees.js';
import { scheduledTools } from './tools/scheduled.js';
import { systemTools } from './tools/system.js';
import { transactionTools } from './tools/transactions.js';

const searchTools: ToolDefinition = {
  name: 'search_tools',
  description: 'Find tools by a case-insensitive regular expression matched against tool names and descriptions',
  params: {
    query: z.string().describe('Regular expression, for example "transaction" or "^list_"'),
  },
  annotations: { readOnlyHint: true, openWorldHint: false },
  run: async ({ query }: { query: string }) => {
    let pattern: RegExp;
    try {
      pattern = new RegExp(query, 'i');
    } catch {
      throw new YnabCliError(`"${query}" is not a valid regular expression.`, 400);
    }
    return {
      tools: TOOLS.filter((tool) => pattern.test(tool.name) || pattern.test(tool.description)).map((tool) => ({
        name: tool.name,
        description: tool.description,
      })),
    };
  },
  raw: true,
};

/** Every MCP tool. search_tools reads this list, so it cannot drift from what is registered. */
export const TOOLS: ToolDefinition[] = [
  ...budgetTools,
  ...accountTools,
  ...categoryTools,
  ...transactionTools,
  ...scheduledTools,
  ...payeeTools,
  ...monthTools,
  ...systemTools,
  searchTools,
];

export function getTool(name: string): ToolDefinition {
  const tool = TOOLS.find((t) => t.name === name);
  if (!tool) throw new Error(`No MCP tool named ${name}`);
  return tool;
}

export function createMcpServer(): McpServer {
  const server = new McpServer({ name: 'ynab', version: VERSION });
  // The SDK's overloads recurse too deeply over a schema typed this loosely
  const register = server.registerTool.bind(server) as unknown as (
    name: string,
    config: { description: string; inputSchema: ToolDefinition['params']; annotations: ToolAnnotations },
    handler: (args: unknown) => unknown
  ) => unknown;
  for (const tool of TOOLS) {
    register(
      tool.name,
      { description: tool.description, inputSchema: tool.params, annotations: toolAnnotations(tool) },
      (args) => runTool(tool, args)
    );
  }

  // Registration above is what tools/list is answered from. Calls are answered here rather
  // than by the SDK, which drops arguments a tool does not have and reports a bad argument
  // in its own words: runTool refuses both in the one error shape, and a call without an
  // arguments member (which MCP allows) is a call with none.
  server.server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const tool = TOOLS.find((t) => t.name === request.params.name);
    if (!tool) {
      return toolError(
        new YnabCliError(`No tool is named "${request.params.name}".`, 404, {
          hint: 'Call search_tools with a word for what you want to do, for example "transaction".',
        })
      );
    }
    return runTool(tool, request.params.arguments);
  });
  return server;
}

export async function runMcpServer(): Promise<void> {
  await createMcpServer().connect(new StdioServerTransport());
}
