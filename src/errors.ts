// Error hierarchy mirroring the original Stainless-generated SDK, so callers
// can keep using `err instanceof ValTown.APIError`-style checks.
//
// Non-2xx responses are converted to these classes by an interceptor on the
// underlying Hey API client; network/timeout failures are raised directly by
// the retrying fetch wrapper in index.ts.

export class APIError extends Error {
  readonly status: number | undefined;
  readonly headers: Headers | undefined;
  readonly request: Request | undefined;
  readonly body: unknown;

  constructor(
    message: string,
    opts: APIErrorFields = {},
  ) {
    super(message);
    this.name = 'APIError';
    this.status = opts.status;
    this.headers = opts.headers;
    this.request = opts.request;
    this.body = opts.body;
  }

  /**
   * Build the message from a raw response body the way Stainless does:
   * try the body's `message`/`error.message` fields, otherwise stringify.
   */
  static messageFromBody(body: unknown): string | undefined {
    if (body == null) return undefined;
    if (typeof body === 'string') return body.trim() === '' ? undefined : body;
    const candidate =
      (body as any).error?.message ??
      (body as any).message ??
      (body as any).error;
    if (typeof candidate === 'string' && candidate !== '') return candidate;
    try {
      return JSON.stringify(body);
    } catch {
      return undefined;
    }
  }
}

export class APIUserAbortError extends APIError {
  constructor() {
    super('Request was aborted by the user.');
    this.name = 'APIUserAbortError';
  }
}

export class APIConnectionError extends APIError {
  constructor(opts: { cause?: unknown } = {}) {
    const message =
      opts.cause instanceof Error
        ? `Connection error: ${opts.cause.message}`
        : 'Connection error.';
    super(message);
    this.name = 'APIConnectionError';
    if (opts.cause) this.cause = opts.cause;
  }
}

export class APIConnectionTimeoutError extends APIError {
  constructor(opts: { cause?: unknown; timeout?: number } = {}) {
    const ms = opts.timeout ?? 60000;
    super(`Request timed out after ${ms}ms.`);
    this.name = 'APIConnectionTimeoutError';
    if (opts.cause) this.cause = opts.cause;
  }
}

export class BadRequestError extends APIError {
  constructor(opts: APIErrorOpts = {}) {
    super(messageFor('BadRequestError', opts), opts);
    this.name = 'BadRequestError';
  }
}
export class AuthenticationError extends APIError {
  constructor(opts: APIErrorOpts = {}) {
    super(messageFor('AuthenticationError', opts), opts);
    this.name = 'AuthenticationError';
  }
}
export class PermissionDeniedError extends APIError {
  constructor(opts: APIErrorOpts = {}) {
    super(messageFor('PermissionDeniedError', opts), opts);
    this.name = 'PermissionDeniedError';
  }
}
export class NotFoundError extends APIError {
  constructor(opts: APIErrorOpts = {}) {
    super(messageFor('NotFoundError', opts), opts);
    this.name = 'NotFoundError';
  }
}
export class UnprocessableEntityError extends APIError {
  constructor(opts: APIErrorOpts = {}) {
    super(messageFor('UnprocessableEntityError', opts), opts);
    this.name = 'UnprocessableEntityError';
  }
}
export class RateLimitError extends APIError {
  constructor(opts: APIErrorOpts = {}) {
    super(messageFor('RateLimitError', opts), opts);
    this.name = 'RateLimitError';
  }
}
export class InternalServerError extends APIError {
  constructor(opts: APIErrorOpts = {}) {
    super(messageFor('InternalServerError', opts), opts);
    this.name = 'InternalServerError';
  }
}

type APIErrorFields = {
  status?: number;
  headers?: Headers;
  request?: Request;
  body?: unknown;
};

type APIErrorOpts = APIErrorFields;

function messageFor(name: string, opts: APIErrorOpts): string {
  const bodyMessage = APIError.messageFromBody(opts.body);
  const status = opts.status ?? 0;
  return bodyMessage ? `${status} ${name}: ${bodyMessage}` : `${status} ${name}`;
}

/** Map an HTTP status to the matching error class, like Stainless does. */
export function errorFromStatus(
  status: number,
  body: unknown,
  headers?: Headers,
  request?: Request,
): APIError {
  const opts: APIErrorOpts = { status, headers, body, request };
  switch (true) {
    case status === 400:
      return new BadRequestError(opts);
    case status === 401:
      return new AuthenticationError(opts);
    case status === 403:
      return new PermissionDeniedError(opts);
    case status === 404:
      return new NotFoundError(opts);
    case status === 422:
      return new UnprocessableEntityError(opts);
    case status === 429:
      return new RateLimitError(opts);
    case status >= 500:
      return new InternalServerError(opts);
    default:
      return new APIError(messageFor('APIError', opts), opts);
  }
}