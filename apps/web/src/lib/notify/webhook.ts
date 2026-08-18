import { createHmac } from 'node:crypto';
import { assertPublicHttpUrl } from '@/lib/security/ssrf';

/**
 * Signed webhook delivery.
 *
 * The signature scheme mirrors what receivers already know how to verify:
 *
 *   X-StatusPage-Timestamp: <unix seconds>
 *   X-StatusPage-Signature: v1=<hex hmac-sha256 of "<timestamp>.<body>">
 *
 * Signing the timestamp *with* the body is the part that matters: signing only
 * the body lets an attacker who captured one delivery replay it forever. The
 * receiver is expected to reject a timestamp outside a few minutes' skew --
 * that instruction ships with the secret when a webhook is registered.
 */
export interface WebhookResult {
  ok: boolean;
  status?: number;
  error?: string;
}

const TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 8 * 1024;

export function signPayload(secret: string, timestamp: number, body: string): string {
  return `v1=${createHmac('sha256', secret).update(`${timestamp}.${body}`).digest('hex')}`;
}

export async function deliverWebhook(input: {
  endpoint: string;
  secret: string;
  payload: unknown;
  deliveryId: string;
}): Promise<WebhookResult> {
  // Re-validate at send time, not just at registration time: DNS changes, and a
  // hostname that was public last week can point at 10.0.0.5 today.
  const check = await assertPublicHttpUrl(input.endpoint);
  if (!check.ok) return { ok: false, error: `endpoint rejected: ${check.reason}` };

  const body = JSON.stringify(input.payload);
  const timestamp = Math.floor(Date.now() / 1000);

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(input.endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'StatusPage-Webhook/1.0',
        'X-StatusPage-Delivery': input.deliveryId,
        'X-StatusPage-Timestamp': String(timestamp),
        'X-StatusPage-Signature': signPayload(input.secret, timestamp, body),
      },
      body,
      signal: controller.signal,
      // Following a redirect would let a validated public endpoint bounce us to
      // an internal one, re-opening the SSRF hole the check above just closed.
      redirect: 'manual',
    });

    // Read and discard a bounded amount of the response so a subscriber cannot
    // stream gigabytes at us; we never use the body for anything.
    await readBounded(response);

    if (response.status >= 300 && response.status < 400) {
      return { ok: false, status: response.status, error: 'endpoint responded with a redirect' };
    }
    if (!response.ok) return { ok: false, status: response.status, error: `endpoint responded ${response.status}` };
    return { ok: true, status: response.status };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'unknown transport error';
    return { ok: false, error: message.slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}

async function readBounded(response: Response): Promise<void> {
  const reader = response.body?.getReader();
  if (!reader) return;
  let read = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      read += value?.byteLength ?? 0;
      if (read > MAX_RESPONSE_BYTES) break;
    }
  } catch {
    /* the body is irrelevant; failures here are not delivery failures */
  } finally {
    await reader.cancel().catch(() => {});
  }
}
