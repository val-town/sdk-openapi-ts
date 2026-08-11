import { describe, expect, it } from 'vitest';
import ValTown, {
  APIUserAbortError,
  APIConnectionTimeoutError,
  AuthenticationError,
  BadRequestError,
  InternalServerError,
  NotFoundError,
  RateLimitError,
} from '../src/index';

interface MockRequest {
  method: string;
  url: string;
  headers: Headers;
  body?: unknown;
}

/** Collect every outgoing request into `calls` while answering with `respond`. */
function mockFetch(
  calls: MockRequest[],
  respond: (req: Request, attempt: number) => Response | Promise<Response>,
  opts: { honorAbort?: boolean } = {},
) {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const request = input instanceof Request ? input : new Request(input, init);
    let body: unknown;
    const text = await request.text();
    if (text) {
      try {
        body = JSON.parse(text);
      } catch {
        body = text;
      }
    }
    calls.push({ method: request.method, url: request.url, headers: request.headers, body });
    if (opts.honorAbort) {
      return new Promise<Response>((resolve, reject) => {
        request.signal.addEventListener('abort', () =>
          reject(request.signal.reason ?? new DOMException('Aborted', 'AbortError')),
        );
      });
    }
    return respond(request, calls.length);
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const TOKEN = 'test-token-123';

describe('ValTown call styles', () => {
  it('sends typed JSON requests through the resource tree', async () => {
    const calls: MockRequest[] = [];
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch(calls, () =>
        jsonResponse({ message: 'Email sent!', id: 'e_1' }),
      ),
    });

    const response = await client.emails.send({ to: 'hi@val.town', subject: 'yo' });

    expect(response).toEqual({ message: 'Email sent!', id: 'e_1' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('https://api.val.town/v1/email');
    expect(calls[0]!.headers.get('authorization')).toBe(`Bearer ${TOKEN}`);
    expect(calls[0]!.body).toEqual({ to: 'hi@val.town', subject: 'yo' });
  });

  it('nests resources: client.me.vals.list()', async () => {
    const calls: MockRequest[] = [];
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch(calls, () =>
        jsonResponse({ data: [], links: { self: 'https://api.val.town/v2/me/vals' } }),
      ),
    });

    const page = await client.me.vals.list({ offset: 0, limit: 10 });

    expect(page.data).toEqual([]);
    expect(calls[0]!.url).toBe('https://api.val.town/v2/me/vals?offset=0&limit=10');
  });

  it('interpolates path params and sends body: client.vals.branches.create()', async () => {
    const calls: MockRequest[] = [];
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch(calls, () => jsonResponse({ id: 'b_1' })),
    });

    await client.vals.branches.create({ val_id: 'v_42', name: 'staging' });

    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.url).toBe('https://api.val.town/v2/vals/v_42/branches');
    expect(calls[0]!.body).toEqual({ name: 'staging' });
  });

  it('deeply nested: client.alias.username.valName.retrieve()', async () => {
    const calls: MockRequest[] = [];
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch(calls, () => jsonResponse({ id: 'v_1' })),
    });

    await client.alias.username.valName.retrieve({ username: 'steve', val_name: 'hello' });

    expect(calls[0]!.url).toBe('https://api.val.town/v2/alias/vals/steve/hello');
  });

  it('does not send Authorization when no token is configured', async () => {
    const calls: MockRequest[] = [];
    const client = new ValTown({ fetch: mockFetch(calls, () => jsonResponse({})) });
    await client.alias.username.retrieve({ username: 'steve' });
    expect(calls[0]!.headers.get('authorization')).toBeNull();
  });

  it('falls back to the VAL_TOWN_API_KEY environment variable', async () => {
    const calls: MockRequest[] = [];
    const previous = process.env.VAL_TOWN_API_KEY;
    process.env.VAL_TOWN_API_KEY = 'env-key';
    try {
      const client = new ValTown({ fetch: mockFetch(calls, () => jsonResponse({})) });
      await client.me.vals.list({ offset: 0, limit: 1 });
      expect(calls[0]!.headers.get('authorization')).toBe('Bearer env-key');
    } finally {
      if (previous === undefined) delete process.env.VAL_TOWN_API_KEY;
      else process.env.VAL_TOWN_API_KEY = previous;
    }
  });

  it('supports the undocumented-endpoint escape hatch: client.get()', async () => {
    const calls: MockRequest[] = [];
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch(calls, () => jsonResponse({ ok: true })),
    });
    const data = await client.get('/v1/telemetry/logs', { query: { limit: 5 } });
    expect(data).toEqual({ ok: true });
    expect(calls[0]!.method).toBe('GET');
    expect(calls[0]!.url).toBe('https://api.val.town/v1/telemetry/logs?limit=5');
  });
});

describe('error handling', () => {
  it('throws typed errors with status on non-2xx', async () => {
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch([], () =>
        jsonResponse({ error: { message: 'bad token' } }, 401),
      ),
    });

    await expect(client.me.profile.retrieve()).rejects.toSatisfy((err: unknown) => {
      expect(err).toBeInstanceOf(AuthenticationError);
      expect(err).toBeInstanceOf(ValTown.APIError);
      expect((err as AuthenticationError).status).toBe(401);
      expect((err as AuthenticationError).message).toContain('bad token');
      return true;
    });
  });

  it.each([
    [400, BadRequestError],
    [404, NotFoundError],
    [429, RateLimitError],
    [500, InternalServerError],
  ] as const)('maps status %s to %s', async (status, ErrorClass) => {
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch([], () => jsonResponse({ message: 'nope' }, status)),
    });
    await expect(client.users.get({ user_id: 'u_1' })).rejects.toBeInstanceOf(ErrorClass);
  });
});

describe('retries and timeouts', () => {
  it('retries 429 responses and succeeds', async () => {
    const calls: MockRequest[] = [];
    let attempt = 0;
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch(calls, () => {
        attempt += 1;
        return attempt === 1
          ? jsonResponse({ message: 'slow down' }, 429)
          : jsonResponse({ id: 'ok' });
      }),
    });

    const data = await client.vals.retrieve({ val_id: 'v_1' });
    expect(data).toEqual({ id: 'ok' });
    expect(calls).toHaveLength(2);
  });

  it('throws InternalServerError once retries are exhausted', async () => {
    const calls: MockRequest[] = [];
    const client = new ValTown({
      bearerToken: TOKEN,
      maxRetries: 2,
      fetch: mockFetch(calls, () => jsonResponse({ message: 'boom' }, 500)),
    });

    await expect(client.vals.retrieve({ val_id: 'v_1' })).rejects.toBeInstanceOf(InternalServerError);
    expect(calls).toHaveLength(3); // 1 + 2 retries
  });

  it('does not retry 4xx errors', async () => {
    const calls: MockRequest[] = [];
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch(calls, () => jsonResponse({ message: 'no' }, 403)),
    });
    await expect(client.vals.retrieve({ val_id: 'v_1' })).rejects.toBeInstanceOf(ValTown.PermissionDeniedError);
    expect(calls).toHaveLength(1);
  });

  it('throws APIConnectionTimeoutError when the request exceeds the timeout', async () => {
    const client = new ValTown({
      bearerToken: TOKEN,
      timeout: 50,
      fetch: mockFetch([], () => new Promise(() => {}), { honorAbort: true }),
    });

    await expect(client.me.profile.retrieve()).rejects.toBeInstanceOf(APIConnectionTimeoutError);
  });

  it('throws APIUserAbortError when the caller aborts', async () => {
    const controller = new AbortController();
    const client = new ValTown({
      bearerToken: TOKEN,
      fetch: mockFetch([], () => new Promise(() => {}), { honorAbort: true }),
    });

    const promise = client.vals.list({ limit: 20 }, { signal: controller.signal });
    controller.abort();
    await expect(promise).rejects.toBeInstanceOf(APIUserAbortError);
  });
});