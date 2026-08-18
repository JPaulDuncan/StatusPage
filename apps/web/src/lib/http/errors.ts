/**
 * A closed set of API errors.
 *
 * Every failure the client is allowed to see is enumerated here with a stable
 * machine-readable `code`. Anything else becomes a generic 500 with a
 * correlation id -- the details go to the server log, not to the caller.
 * Leaking a stack trace or a database message is how an attacker learns your
 * schema, your ORM and your file layout.
 */
export type ApiErrorCode =
  | 'bad_request'
  | 'validation_failed'
  | 'unauthorized'
  | 'forbidden'
  | 'not_found'
  | 'conflict'
  | 'payload_too_large'
  | 'unsupported_media_type'
  | 'rate_limited'
  | 'internal_error'
  | 'service_unavailable';

const STATUS: Record<ApiErrorCode, number> = {
  bad_request: 400,
  validation_failed: 422,
  unauthorized: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  payload_too_large: 413,
  unsupported_media_type: 415,
  rate_limited: 429,
  internal_error: 500,
  service_unavailable: 503,
};

export interface FieldError {
  field: string;
  message: string;
}

export class ApiError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly fields?: FieldError[];
  readonly headers?: Record<string, string>;

  constructor(code: ApiErrorCode, message: string, options?: { fields?: FieldError[]; headers?: Record<string, string> }) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = STATUS[code];
    this.fields = options?.fields;
    this.headers = options?.headers;
  }

  static badRequest(message = 'The request could not be understood.') {
    return new ApiError('bad_request', message);
  }
  static unauthorized(message = 'Authentication is required.') {
    return new ApiError('unauthorized', message, {
      headers: { 'WWW-Authenticate': 'Bearer realm="statuspage"' },
    });
  }
  static forbidden(message = 'This credential is not permitted to perform that action.') {
    return new ApiError('forbidden', message);
  }
  static notFound(message = 'Not found.') {
    return new ApiError('not_found', message);
  }
  static conflict(message: string) {
    return new ApiError('conflict', message);
  }
  static validation(fields: FieldError[]) {
    return new ApiError('validation_failed', 'One or more fields are invalid.', { fields });
  }
  static rateLimited(retryAfterSeconds: number) {
    return new ApiError('rate_limited', 'Too many requests.', {
      headers: { 'Retry-After': String(retryAfterSeconds) },
    });
  }
}
