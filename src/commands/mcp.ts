import { Command } from 'commander';
import { withErrorHandling } from '../lib/command-utils.js';
import { addExamples } from '../lib/options.js';
import { runMcpServer } from '../mcp/server.js';

export function createMcpCommand(): Command {
  const cmd = new Command('mcp').description(
    'Run the YNAB MCP server on stdio. Its tools mirror the CLI commands: same inputs, same results'
  );
  addExamples(cmd, ['ynab mcp', 'claude mcp add ynab -- ynab mcp']);

  cmd.action(
    withErrorHandling(async () => {
      await runMcpServer();
    })
  );

  return cmd;
}
