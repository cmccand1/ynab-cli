import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { BUDGET, TRANSACTION } from '../test-support/ids.js';
import { client } from './api-client.js';
import { describeError } from './errors.js';

/**
 * Failures the API cannot describe itself (no connection, a proxy page instead of JSON)
 * must come out the same whether the request went through the SDK or through rawApiCall.
 */

const realFetch = globalThis.fetch;
let calls = 0;

function respondWith(respond: () => Response): void {
  globalThis.fetch = (async () => {
    calls++;
    return respond();
  }) as unknown as typeof fetch;
}

async function errorOf(call: () => Promise<unknown>) {
  try {
    await call();
  } catch (error) {
    return describeError(error);
  }
  throw new Error('expected the call to fail');
}

const viaSdk = () => client.getAccounts(BUDGET);
const viaRaw = () => client.rawApiCall('GET', `/plans/${BUDGET}/accounts`);

beforeEach(() => {
  calls = 0;
  vi.stubEnv('YNAB_API_KEY', 'test-token');
  client.clearApi();
});

afterEach(() => {
  globalThis.fetch = realFetch;
  vi.unstubAllEnvs();
  client.clearApi();
});

describe.each([
  ['the SDK', viaSdk],
  ['rawApiCall', viaRaw],
])('a failed request through %s', (_label, call) => {
  it('reports no connection as network_error 503 with the reason', async () => {
    globalThis.fetch = (async () => {
      throw new TypeError('fetch failed');
    }) as unknown as typeof fetch;
    expect(await errorOf(call)).toEqual({
      name: 'network_error',
      detail: 'Could not reach the YNAB API: fetch failed',
      statusCode: 503,
      hint: 'Check the network connection, then retry.',
    });
  });

  it('reports a non-JSON error page with its real HTTP status', async () => {
    respondWith(() => new Response('<html><body>Bad Gateway</body></html>', { status: 502, statusText: 'Bad Gateway' }));
    expect(await errorOf(call)).toMatchObject({ name: 'api_error', statusCode: 502, detail: 'HTTP 502 Bad Gateway: Bad Gateway' });
  });

  it('reports a 2xx answer that is not JSON as api_error 502', async () => {
    respondWith(() => new Response('<html>maintenance</html>', { status: 200 }));
    expect(await errorOf(call)).toMatchObject({ name: 'api_error', statusCode: 502 });
  });

  it("keeps YNAB's own error name, with the status and a hint", async () => {
    respondWith(
      () =>
        new Response(JSON.stringify({ error: { id: '429', name: 'too_many_requests', detail: 'Too many requests' } }), {
          status: 429,
        })
    );
    expect(await errorOf(call)).toMatchObject({ name: 'too_many_requests', statusCode: 429, hint: expect.stringContaining('200 requests') });
  });

  it('takes the status from the response when the error object is not in YNAB\'s shape', async () => {
    // A gateway or proxy in between: an "error" object, but no YNAB id or name
    respondWith(() => new Response(JSON.stringify({ error: { code: 429, message: 'Rate limit exceeded' } }), { status: 429 }));
    expect(await errorOf(call)).toMatchObject({
      name: 'api_error',
      detail: 'Rate limit exceeded',
      statusCode: 429,
      hint: expect.stringContaining('200 requests'),
    });
    respondWith(() => new Response(JSON.stringify({ error: { message: 'Invalid credentials' } }), { status: 401 }));
    expect(await errorOf(call)).toMatchObject({ statusCode: 401, hint: expect.stringContaining('ynab auth login') });
  });

  it('maps a 401 to statusCode 401 with the login hint', async () => {
    respondWith(
      () => new Response(JSON.stringify({ error: { id: '401', name: 'unauthorized', detail: 'Unauthorized' } }), { status: 401 })
    );
    expect(await errorOf(call)).toMatchObject({ name: 'unauthorized', statusCode: 401, hint: expect.stringContaining('ynab auth login') });
  });
});

describe('rawApiCall', () => {
  it('returns null for an empty successful answer', async () => {
    respondWith(() => new Response('', { status: 200 }));
    expect(await viaRaw()).toBeNull();
  });
});

describe('inputs refused before any request', () => {
  beforeEach(() => respondWith(() => new Response('{"data":{}}', { status: 200 })));

  it('refuses an empty ID, which would otherwise address the whole collection', async () => {
    expect(await errorOf(() => client.getTransaction('', BUDGET))).toMatchObject({
      statusCode: 400,
      detail: 'Transaction ID cannot be empty.',
    });
    expect(await errorOf(() => client.deleteTransaction('  ', BUDGET))).toMatchObject({ statusCode: 400 });
    expect(await errorOf(() => client.getAccount('', BUDGET))).toMatchObject({ statusCode: 400 });
    expect(calls).toBe(0);
  });

  it('refuses an empty budget instead of silently using the default', async () => {
    vi.stubEnv('YNAB_BUDGET_ID', BUDGET);
    expect(await errorOf(() => client.getTransaction(TRANSACTION, ''))).toMatchObject({
      statusCode: 400,
      detail: 'Budget cannot be empty.',
    });
    expect(calls).toBe(0);
  });
});

describe('verifyToken', () => {
  it('asks YNAB about the given token without caching it for later requests', async () => {
    const seen: string[] = [];
    globalThis.fetch = (async (_input: unknown, init?: { headers?: Record<string, string> }) => {
      seen.push(String(new Headers(init?.headers).get('Authorization')));
      return new Response(JSON.stringify({ data: { user: { id: 'user-1' }, accounts: [], server_knowledge: 1 } }), { status: 200 });
    }) as unknown as typeof fetch;

    expect(await client.verifyToken('candidate-token')).toEqual({ id: 'user-1' });
    await client.getAccounts(BUDGET);
    expect(seen).toEqual(['Bearer candidate-token', 'Bearer test-token']);
  });

  it('throws the 401 when YNAB rejects the token', async () => {
    respondWith(
      () => new Response(JSON.stringify({ error: { id: '401', name: 'unauthorized', detail: 'Unauthorized' } }), { status: 401 })
    );
    expect(await errorOf(() => client.verifyToken('bad'))).toMatchObject({ name: 'unauthorized', statusCode: 401 });
  });
});
