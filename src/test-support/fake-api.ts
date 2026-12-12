import type { PlannedRequest } from '../lib/dry-run.js';

export interface RecordedRequest {
  method: string;
  /** Path after the API base URL, including any query string */
  path: string;
  body?: unknown;
}

/** A canned response: the JSON body, or a function of the request that returns it. */
export type Route = unknown | ((request: RecordedRequest) => unknown);

const BASE = 'https://api.ynab.com/v1';

/**
 * Run `fn` with global fetch replaced by a stand-in for the YNAB API, using the real
 * YnabClient and the real ynab SDK. `routes` maps "METHOD /path" (the path may end in * to
 * match a prefix) to the `data` of the response. Unmatched requests fail the test.
 *
 * Returns every request sent, so a test can check exactly what went over the wire, and in
 * particular that a command's --dry-run lists the same writes the real run sends.
 *
 * Set YNAB_API_KEY in the test (no keychain token is needed) and pass an explicit budget ID.
 */
export async function withFakeApi<T>(
  routes: Record<string, Route>,
  fn: () => Promise<T>
): Promise<{ result: T; requests: RecordedRequest[]; writes: RecordedRequest[] }> {
  const requests: RecordedRequest[] = [];
  const realFetch = globalThis.fetch;
  const previousKey = process.env.YNAB_API_KEY;
  process.env.YNAB_API_KEY = previousKey || 'test-token';

  const fakeFetch = async (input: unknown, init?: { method?: string; body?: unknown }) => {
    const url = typeof input === 'string' ? input : String((input as { url?: string }).url ?? input);
    const method = (init?.method ?? 'GET').toUpperCase();
    const path = url.startsWith(BASE) ? url.slice(BASE.length) : url;
    const request: RecordedRequest = { method, path };
    if (typeof init?.body === 'string' && init.body !== '') request.body = JSON.parse(init.body);
    requests.push(request);

    const pathOnly = path.split('?')[0];
    const key = Object.keys(routes).find((candidate) => {
      const [routeMethod, routePath] = candidate.split(' ');
      if (routeMethod !== method) return false;
      return routePath.endsWith('*') ? pathOnly.startsWith(routePath.slice(0, -1)) : routePath === pathOnly;
    });
    if (key === undefined) {
      return new Response(JSON.stringify({ error: { id: '404', name: 'not_found', detail: `No fake route for ${method} ${path}` } }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const route = routes[key];
    const data = typeof route === 'function' ? (route as (r: RecordedRequest) => unknown)(request) : route;
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };

  globalThis.fetch = fakeFetch as unknown as typeof fetch;
  try {
    const result = await fn();
    return { result, requests, writes: requests.filter((r) => r.method !== 'GET') };
  } finally {
    globalThis.fetch = realFetch;
    if (previousKey === undefined) delete process.env.YNAB_API_KEY;
    else process.env.YNAB_API_KEY = previousKey;
  }
}

/** The requests of a dry-run result, as plain objects comparable with RecordedRequest. */
export function plannedWrites(dryRun: unknown): RecordedRequest[] {
  const requests = (dryRun as { requests: PlannedRequest[] }).requests;
  return JSON.parse(JSON.stringify(requests));
}
