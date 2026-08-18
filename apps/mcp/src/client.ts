import type { Config } from './config.js';

/**
 * Thin HTTP client for the StatusPage REST API.
 *
 * Everything the MCP server can do, it does through here -- which means every
 * action is scope-checked, rate-limited and written to the audit log by the
 * same code that handles a human operator or an ordinary integration. There is
 * no privileged path.
 */

export class StatusPageApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fields?: Array<{ field: string; message: string }>;

  constructor(status: number, code: string, message: string, fields?: Array<{ field: string; message: string }>) {
    // The message is composed here, once, and is already safe to show a model:
    // the StatusPage API returns curated error payloads with no stack traces,
    // no SQL and no secrets, and the API key travels in a header rather than in
    // the URL. The MCP SDK turns a thrown error into an `isError` tool result
    // with this text, so this is the string the model actually reads.
    const detail = fields?.map((f) => `${f.field}: ${f.message}`).join('; ');
    super(`Status page API error (${status} ${code}): ${message}${detail ? ` [${detail}]` : ''}`);
    this.name = 'StatusPageApiError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export interface Identity {
  principal: { type: string; label: string | null };
  scopes: string[];
  page: { name: string; url: string | null };
}

export class StatusPageClient {
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;
  private readonly timeoutMs: number;

  constructor(config: Config, apiKeyOverride?: string) {
    this.baseUrl = config.STATUSPAGE_URL.replace(/\/$/, '');
    this.apiKey = apiKeyOverride ?? config.STATUSPAGE_API_KEY;
    this.timeoutMs = config.MCP_REQUEST_TIMEOUT_MS;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
          ...(this.apiKey ? { Authorization: `Bearer ${this.apiKey}` } : {}),
          'User-Agent': 'StatusPage-MCP/1.0',
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: controller.signal,
        // A redirect from the configured status page host to somewhere else
        // would send the API key along with it.
        redirect: 'error',
      });

      const text = await response.text();
      const payload = text ? (JSON.parse(text) as Record<string, unknown>) : {};

      if (!response.ok) {
        const error = (payload.error ?? {}) as { code?: string; message?: string; fields?: Array<{ field: string; message: string }> };
        throw new StatusPageApiError(
          response.status,
          error.code ?? 'unknown',
          error.message ?? `Request failed with status ${response.status}`,
          error.fields,
        );
      }

      return payload as T;
    } catch (err) {
      if (err instanceof StatusPageApiError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new StatusPageApiError(504, 'timeout', `The status page did not respond within ${this.timeoutMs}ms.`);
      }
      throw new StatusPageApiError(502, 'transport_error', err instanceof Error ? err.message : 'Unknown transport error');
    } finally {
      clearTimeout(timer);
    }
  }

  get<T>(path: string): Promise<T> {
    return this.request<T>('GET', path);
  }
  post<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('POST', path, body);
  }
  patch<T>(path: string, body: unknown): Promise<T> {
    return this.request<T>('PATCH', path, body);
  }

  identity(): Promise<Identity> {
    return this.get<Identity>('/api/v1/me');
  }
}

/** Shapes returned by the API, narrowed to what the tools actually use. */
export interface ComponentDto {
  id: string;
  name: string;
  description: string | null;
  status: string;
  group_id: string | null;
}

export interface IncidentUpdateDto {
  id: string;
  status: string;
  body: string;
  display_at: string;
}

export interface IncidentDto {
  id: string;
  kind: string;
  name: string;
  status: string;
  impact: string;
  started_at: string;
  resolved_at: string | null;
  scheduled_for: string | null;
  scheduled_until: string | null;
  component_ids: string[];
  incident_updates: IncidentUpdateDto[];
}

export interface SummaryDto {
  page: { name: string; headline: string | null };
  status: { indicator: string; description: string };
  components: ComponentDto[];
  incidents: IncidentDto[];
  scheduled_maintenances: IncidentDto[];
}
