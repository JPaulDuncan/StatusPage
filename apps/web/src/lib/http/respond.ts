import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { ZodError, type ZodTypeAny, type output } from 'zod';
import { redactSecrets } from '@/lib/security/redact';
import { ApiError, type FieldError } from './errors';

export const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  // API responses are never a document; stop a browser from ever treating one
  // as HTML, which is what turns a reflected value into stored XSS.
  'X-Content-Type-Options': 'nosniff',
  'Cache-Control': 'no-store',
} as const;

export interface ResponseOptions {
  status?: number;
  headers?: Record<string, string>;
  /** Public, cacheable payloads opt in explicitly. */
  cache?: string;
}

export function json<T>(body: T, options: ResponseOptions = {}): NextResponse {
  const headers: Record<string, string> = { ...JSON_HEADERS, ...options.headers };
  if (options.cache) headers['Cache-Control'] = options.cache;
  return NextResponse.json(body as object, { status: options.status ?? 200, headers });
}

export function errorResponse(error: unknown): NextResponse {
  if (error instanceof ApiError) {
    return json(
      {
        error: {
          code: error.code,
          message: error.message,
          ...(error.fields ? { fields: error.fields } : {}),
        },
      },
      { status: error.status, headers: error.headers },
    );
  }

  // Unknown failure: log with a correlation id, return the id and nothing else.
  const incidentId = randomUUID();
  const detail = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  console.error('[api] unhandled error', {
    incidentId,
    detail: redactSecrets(detail),
    stack: error instanceof Error ? redactSecrets(error.stack ?? '') : undefined,
  });
  return json(
    {
      error: {
        code: 'internal_error',
        message: 'An unexpected error occurred. Quote the reference when contacting support.',
        reference: incidentId,
      },
    },
    { status: 500 },
  );
}

/** Route context as App Router hands it over: dynamic segments, awaited. */
export type RouteContext<P extends Record<string, string> = Record<string, never>> = {
  params: Promise<P>;
};

/** Every dynamic route in this API is keyed by a single `[id]` segment. */
export type IdRouteContext = RouteContext<{ id: string }>;

/** Wraps a route handler so no thrown value can escape as an unformatted 500. */
export function handler<C = RouteContext>(fn: (request: Request, context: C) => Promise<NextResponse>) {
  return async (request: Request, context: C): Promise<NextResponse> => {
    try {
      return await fn(request, context);
    } catch (err) {
      return errorResponse(err);
    }
  };
}

const MAX_BODY_BYTES = 256 * 1024;

/**
 * Reads and validates a JSON body.
 *
 * Three separate guards, because each catches a different mistake:
 *  - content type must be JSON, which is what makes this endpoint immune to
 *    HTML form posts and therefore to simple CSRF;
 *  - the body is size-capped before parsing, so a 2 GB upload cannot exhaust
 *    memory before validation runs;
 *  - the schema is `strict()` at the call site, so unknown keys are rejected
 *    rather than silently ignored (mass-assignment).
 */
// Generic over the schema rather than over its output type: schemas that apply
// `.default()` or `.coerce` have an input type that differs from their output,
// and `ZodSchema<T>` forces those to be equal -- which silently infers the
// pre-parse type and reintroduces `undefined` on every defaulted field.
export async function readJson<S extends ZodTypeAny>(request: Request, schema: S): Promise<output<S>> {
  const contentType = request.headers.get('content-type') ?? '';
  if (!contentType.split(';')[0]?.trim().match(/^application\/(json|.+\+json)$/)) {
    throw new ApiError('unsupported_media_type', 'Request body must be application/json.');
  }

  const declared = request.headers.get('content-length');
  if (declared && Number(declared) > MAX_BODY_BYTES) {
    throw new ApiError('payload_too_large', 'Request body is too large.');
  }

  const raw = await request.text();
  if (Buffer.byteLength(raw, 'utf8') > MAX_BODY_BYTES) {
    throw new ApiError('payload_too_large', 'Request body is too large.');
  }
  if (raw.trim() === '') throw ApiError.badRequest('Request body is empty.');

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw ApiError.badRequest('Request body is not valid JSON.');
  }

  const result = schema.safeParse(parsed);
  if (!result.success) throw ApiError.validation(zodFields(result.error));
  return result.data;
}

export function parseQuery<S extends ZodTypeAny>(request: Request, schema: S): output<S> {
  const url = new URL(request.url);
  const raw: Record<string, string> = {};
  for (const [k, v] of url.searchParams) raw[k] = v;
  const result = schema.safeParse(raw);
  if (!result.success) throw ApiError.validation(zodFields(result.error));
  return result.data;
}

export function zodFields(error: ZodError): FieldError[] {
  return error.issues.map((issue) => ({
    field: issue.path.join('.') || '(body)',
    message: issue.message,
  }));
}
