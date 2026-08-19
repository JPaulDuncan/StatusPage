/**
 * The client-side view of an API error.
 *
 * Kept apart from the fetch helper so the public pages can describe an error
 * without pulling the admin console's request machinery into their bundle.
 */
export class ApiClientError extends Error {
  readonly status: number;
  readonly fields?: Array<{ field: string; message: string }>;

  constructor(message: string, status: number, fields?: Array<{ field: string; message: string }>) {
    super(message);
    this.name = 'ApiClientError';
    this.status = status;
    this.fields = fields;
  }
}

/**
 * Turns any thrown value into something worth showing a person.
 *
 * Field-level messages win over the summary because they are the actionable
 * half: "scheduled_until must be after scheduled_for" tells the operator what
 * to change, "One or more fields are invalid" does not. Anything that is not an
 * ApiClientError -- a network failure, a bug -- gets the caller's fallback
 * rather than a raw exception message.
 */
export function describeError(error: unknown, fallback: string): string {
  if (error instanceof ApiClientError) return error.fields?.[0]?.message ?? error.message;
  return fallback;
}
