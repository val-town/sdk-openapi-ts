// Val Town API client — a port of @valtown/sdk generated with Hey API's
// openapi-ts (https://heyapi.dev) instead of Stainless.
//
// The generated code lives in ./client (do not edit by hand; see
// package.json scripts for regeneration). This file adds the thin compat
// layer that matches the original SDK's ergonomics:
//   - `new ValTown({ bearerToken })` (also reads VAL_TOWN_API_KEY)
//   - `client.me.vals.list(...)`-style resource trees
//   - retries + timeouts (default 2 retries, 60s)
//   - typed errors: APIError / BadRequestError / ... thrown on non-2xx
import {
  ValTown as GeneratedValTown,
} from './client/sdk.gen';
import {
  createClient,
  type Client,
  type RequestOptions,
} from './client/client';
import {
  APIError,
  APIConnectionError,
  APIConnectionTimeoutError,
  APIUserAbortError,
  errorFromStatus,
} from './errors';

import * as Errors from './errors';
import { CursorPage, PagePromise, type CursorPageShape } from './pagination';

export * from './errors';
export { CursorPage, PagePromise, type CursorPageShape } from './pagination';
export type * from './client/types.gen';
export type {
  Config,
  RequestOptions as ClientRequestOptions,
  RequestResult,
  ResponseStyle,
} from './client/client';
export type { Options } from './client/sdk.gen';

export const VERSION = '0.1.0';
export const DEFAULT_BASE_URL = 'https://api.val.town';
export const DEFAULT_MAX_RETRIES = 2;
export const DEFAULT_TIMEOUT = 60_000;

export interface ValTownOptions {
  /**
   * API key used for `Authorization: Bearer <token>`. Defaults to the
   * `VAL_TOWN_API_KEY` environment variable.
   */
  bearerToken?: string | null;
  /** Base URL for all requests. Defaults to https://api.val.town */
  baseURL?: string;
  /** Maximum number of automatic retries. Default 2. Set to 0 to disable. */
  maxRetries?: number;
  /** Request timeout in milliseconds. Default 60_000. */
  timeout?: number;
  /** Custom fetch implementation. Defaults to globalThis.fetch. */
  fetch?: typeof globalThis.fetch;
  /** Default HTTP headers applied to every request. */
  headers?: Record<string, string | undefined>;
  /**
   * Any additional configuration passed straight through to the underlying
   * Hey API fetch client (credentials, querySerializer, ...).
   */
  fetchOptions?: Record<string, unknown>;
}

type RawRequestOptions = Omit<RequestOptions, 'url' | 'method'>;

function resolveBearerToken(options: ValTownOptions): string | null {
  if (options.bearerToken != null && options.bearerToken !== '') {
    return options.bearerToken;
  }
  const env =
    typeof process !== 'undefined' && process.env
      ? process.env.VAL_TOWN_API_KEY
      : undefined;
  return env && env !== '' ? env : null;
}

const RETRYABLE_STATUS = new Set([408, 409, 429, 500, 502, 503, 504]);

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Roughly matches the original SDK's exponential backoff with jitter. */
function backoffMs(attempt: number, retryAfterSeconds?: number): number {
  if (retryAfterSeconds != null) return retryAfterSeconds * 1000;
  const base = 0.5 * 2 ** attempt; // 0.5s, 1s, 2s, ...
  const jitter = 1 - Math.random() * 0.25; // up to 25% less
  return Math.min(base * jitter, 20_000);
}

function isAbortReason(err: unknown): err is APIError {
  return err instanceof APIError;
}

/**
 * Wrap the user's fetch with the original SDK's retry/timeout behavior:
 *   - per-attempt timeout (APIConnectionTimeoutError on expiry)
 *   - retries on connection errors and 408/409/429/5xx responses
 *   - honors Retry-After, respects caller-provided abort signals
 */
function buildRetryingFetch(
  fetchFn: typeof globalThis.fetch,
  opts: { maxRetries: number; timeout: number },
): typeof globalThis.fetch {
  return async function retryingFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const request = input instanceof Request ? input : new Request(input, init);
    let attempt = 0;
    for (;;) {
      const controller = new AbortController();
      const timeoutId = setTimeout(
        () =>
          controller.abort(
            new APIConnectionTimeoutError({ timeout: opts.timeout }),
          ),
        opts.timeout,
      );
      const onUserAbort = () =>
        controller.abort(
          request.signal.reason instanceof Error
            ? request.signal.reason
            : new APIUserAbortError(),
        );
      const hadSignal = request.signal != null;
      if (hadSignal) {
        if (request.signal.aborted) {
          clearTimeout(timeoutId);
          throw new APIUserAbortError();
        }
        request.signal.addEventListener('abort', onUserAbort, { once: true });
      }

      let response: Response | undefined;
      let failure: unknown;
      try {
        response = await fetchFn(
          new Request(request, { signal: controller.signal }),
        );
      } catch (err) {
        failure = err;
      }

      if (hadSignal) request.signal.removeEventListener('abort', onUserAbort);
      clearTimeout(timeoutId);

      // Non-2xx HTTP failures are returned (not thrown) so the Hey API client
      // can run its error interceptors; we only retry with a fresh attempt.
      const retryableStatus =
        response != null && RETRYABLE_STATUS.has(response.status);
      const canRetry = attempt < opts.maxRetries;

      if (!failure && response && !retryableStatus) {
        return response;
      }

      if (!canRetry) {
        if (failure) {
          const reason = controller.signal.reason;
          if (isAbortReason(reason)) throw reason;
          throw new APIConnectionError({ cause: failure });
        }
        return response as Response;
      }

      if (failure) {
        const reason = controller.signal.reason;
        if (isAbortReason(reason)) throw reason; // timeout/user-abort: no retry
      }

      const retryAfter = response?.headers.get('retry-after');
      const retryAfterSeconds = retryAfter
        ? Number(retryAfter)
        : Number.isNaN(Number(retryAfter))
          ? undefined
          : Number(retryAfter) || undefined;
      await sleep(backoffMs(attempt, retryAfterSeconds));
      attempt += 1;
    }
  };
}

function mapErrorInterceptor(
  error: unknown,
  response: Response | undefined,
  request: Request | undefined,
): unknown {
  if (error instanceof APIError) return error;
  const status = response?.status ?? 0;
  return errorFromStatus(status, error, response?.headers, request);
}

export class ValTown extends GeneratedValTown {
  readonly maxRetries: number;
  readonly timeout: number;
  /** The underlying Hey API fetch client (escape hatch for undocumented calls). */
  readonly raw: Client;

  // Mirror the original SDK's `ValTown.APIError`-style statics.
  static readonly APIError = Errors.APIError;
  static readonly APIUserAbortError = Errors.APIUserAbortError;
  static readonly APIConnectionError = Errors.APIConnectionError;
  static readonly APIConnectionTimeoutError = Errors.APIConnectionTimeoutError;
  static readonly BadRequestError = Errors.BadRequestError;
  static readonly AuthenticationError = Errors.AuthenticationError;
  static readonly PermissionDeniedError = Errors.PermissionDeniedError;
  static readonly NotFoundError = Errors.NotFoundError;
  static readonly UnprocessableEntityError = Errors.UnprocessableEntityError;
  static readonly RateLimitError = Errors.RateLimitError;
  static readonly InternalServerError = Errors.InternalServerError;
  static readonly errorFromStatus = Errors.errorFromStatus;

  constructor(options: ValTownOptions = {}) {
    const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
    const timeout = options.timeout ?? DEFAULT_TIMEOUT;
    const baseURL = options.baseURL ?? DEFAULT_BASE_URL;
    const token = resolveBearerToken(options);
    const fetchFn = options.fetch ?? globalThis.fetch;

    const raw = createClient({
      baseUrl: baseURL,
      throwOnError: true,
      responseStyle: 'data',
      ...(token ? { auth: () => token } : {}),
      fetch: buildRetryingFetch(fetchFn, { maxRetries, timeout }),
      ...options.fetchOptions,
      headers: options.headers,
    });
    raw.interceptors.error.use(mapErrorInterceptor);

    super({ client: raw });
    this.raw = raw;
    this.maxRetries = maxRetries;
    this.timeout = timeout;
  }

  // -- Escape hatches for undocumented endpoints, mirroring the original
  // SDK's `client.get` / `client.post` helpers. The response body is parsed
  // and returned directly; non-2xx responses throw the usual APIError types.

  private request<TData = unknown, TError = unknown>(
    method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
    url: string,
    options?: RawRequestOptions,
  ): Promise<TData> {
    const fn =
      method === 'GET'
        ? this.raw.get.bind(this.raw)
        : method === 'POST'
          ? this.raw.post.bind(this.raw)
          : method === 'PUT'
            ? this.raw.put.bind(this.raw)
            : method === 'PATCH'
              ? this.raw.patch.bind(this.raw)
              : this.raw.delete.bind(this.raw);
    // The underlying client's generic return type unwraps `TData[keyof TData]`
    // for its response-envelope unions; callers of this escape hatch want the
    // parsed body as-is, so cast back to the requested TData.
    return fn<TData, TError, true, 'data'>({
      url,
      ...(options as object),
    }) as unknown as Promise<TData>;
  }

  get<TData = unknown, TError = unknown>(
    url: string,
    options?: RawRequestOptions,
  ): Promise<TData> {
    return this.request('GET', url, options);
  }
  post<TData = unknown, TError = unknown>(
    url: string,
    options?: RawRequestOptions,
  ): Promise<TData> {
    return this.request('POST', url, options);
  }
  put<TData = unknown, TError = unknown>(
    url: string,
    options?: RawRequestOptions,
  ): Promise<TData> {
    return this.request('PUT', url, options);
  }
  patch<TData = unknown, TError = unknown>(
    url: string,
    options?: RawRequestOptions,
  ): Promise<TData> {
    return this.request('PATCH', url, options);
  }
  delete<TData = unknown, TError = unknown>(
    url: string,
    options?: RawRequestOptions,
  ): Promise<TData> {
    return this.request('DELETE', url, options);
  }

  /**
   * Auto-paginate any list method, matching the original SDK's `for await`
   * call style:
   *
   *   for await (const val of client.paginate(client.vals.list, { limit: 20 })) {
   *     console.log(val);
   *   }
   *
   * The returned `PagePromise` resolves to a `CursorPage<T>` (with
   * `.data`, `.hasNextPage()` and `.getNextPage()`). Each page is fetched
   * with the same client (auth, retries, timeout, error mapping).
   */
  paginate<T>(
    list: (params: any, options?: any) => Promise<CursorPageShape<T>>,
    params: any,
    options?: any,
  ): PagePromise<T> {
    const first = list(params, options).then(
      (shape) =>
        new CursorPage<T>(shape, () => this.fetchNextPage<T>(shape.links?.next)),
    );
    return new PagePromise<T>((resolve, reject) =>
      first.then(resolve, reject),
    ) as PagePromise<T>;
  }

  private async fetchNextPage<T>(
    url: string | undefined,
  ): Promise<CursorPage<T>> {
    if (!url) {
      throw new Error(
        'No next page expected; please check `.hasNextPage()` before calling `.getNextPage()`.',
      );
    }
    // Authed endpoints need the bearer header on follow-up pages too.
    const hasAuth = Boolean(this.raw.getConfig().auth);
    // `links.next` is an absolute URL; openapi-ts's buildUrl would prepend a
    // leading slash and break it, so submit just the path + query and let the
    // client's configured base URL apply.
    const next = new URL(url, DEFAULT_BASE_URL);
    const shape = await this.raw.get<CursorPageShape<T>, unknown, true, 'data'>(
      {
        url: next.pathname + next.search,
        ...(hasAuth
          ? { security: [{ scheme: 'bearer', type: 'http' } as const] }
          : {}),
      },
    );
    return new CursorPage<T>(shape, () => this.fetchNextPage<T>(shape.links?.next));
  }
}

export default ValTown;

// Type accessors mirroring the original SDK's `ValTown.EmailSendResponse`
// usage. Generated names differ slightly (e.g. `EmailsSendResponse`); these
// aliases restore the original README's spellings for the common cases.
export namespace ValTown {
  export type ClientOptions = ValTownOptions;
  /** Request body of `client.emails.send()` (generated name: `EmailsSendData`). */
  export type EmailSendParams = import('./client/types.gen').EmailsSendData;
  /** Response of `client.emails.send()` (generated name: `EmailsSendResponse`). */
  export type EmailSendResponse = import('./client/types.gen').EmailsSendResponse;
}