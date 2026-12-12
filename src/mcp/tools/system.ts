import { z } from 'zod/v3';
import { HTTP_METHODS } from '../../lib/api-client.js';
import { authStatus, getUserInfo, rawApi, SYSTEM_HELP } from '../../lib/operations/system.js';
import { anyCase, budgetParam, dryRunParam } from '../params.js';
import type { ToolDefinition } from '../registry.js';

export const systemTools: ToolDefinition[] = [
  {
    name: 'get_user',
    cli: 'user info',
    description: SYSTEM_HELP.userInfo,
    params: {},
    run: getUserInfo,
  },
  {
    name: 'check_auth',
    cli: 'auth status',
    description: SYSTEM_HELP.status,
    params: {},
    run: authStatus,
  },
  {
    name: 'raw_api_call',
    cli: 'api',
    description: SYSTEM_HELP.api,
    params: {
      method: anyCase(z.enum(HTTP_METHODS as [string, ...string[]]), 'upper').describe(SYSTEM_HELP.method),
      path: z.string().describe(SYSTEM_HELP.path),
      data: z.union([z.record(z.unknown()), z.array(z.unknown())]).optional().describe(SYSTEM_HELP.data),
      ...budgetParam,
      ...dryRunParam,
    },
    run: rawApi,
    raw: true,
    // Not idempotent: a POST repeated after a timeout creates the entity twice
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true },
  },
];
