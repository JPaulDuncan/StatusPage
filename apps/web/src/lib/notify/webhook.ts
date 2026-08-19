import { createHmac } from 'node:crypto';
import { request as httpsRequest } from 'node:https';
import { checkServerIdentity } from 'node:tls';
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
 *
 * This uses node:https directly rather than fetch, for one reason: fetch
 * resolves the hostname itself, so the address it connects to is not
 * necessarily the address the SSRF guard just approved. See `deliverWebhook`.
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

  const address = check.addresses?.[0];
  if (!address) return { ok: false, error: 'endpoint did not resolve to a usable address' };

  const url = new URL(input.endpoint);
  const body = JSON.stringify(input.payload);
  const timestamp = Math.floor(Date.now() / 1000);

  return send({
    url,
    address,
    body,
    headers: {
      'Content-Type': 'application/json',
      'Content-Length': String(Buffer.byteLength(body)),
      'User-Agent': 'StatusPage-Webhook/1.0',
      'X-StatusPage-Delivery': input.deliveryId,
      'X-StatusPage-Timestamp': String(timestamp),
      'X-StatusPage-Signature': signPayload(input.secret, timestamp, body),
    },
  });
}

/**
 * Connects to `address` -- the exact IP the guard validated -- while presenting
 * the original hostname for SNI, for the Host header, and for certificate
 * verification.
 *
 * This is what closes the DNS-rebinding window. Handing a hostname to fetch
 * means a second lookup happens between the check and the connection, and an
 * attacker controlling that record can answer "public" the first time and
 * "169.254.169.254" the second. Dialling the validated address removes the
 * second lookup entirely, and pinning `servername` plus `checkServerIdentity`
 * to the hostname means TLS is still verified against the name, not the IP.
 */
function send(input: {
  url: URL;
  address: string;
  body: string;
  headers: Record<string, string>;
}): Promise<WebhookResult> {
  return new Promise((resolve) => {
    let settled = false;
    const finish = (result: WebhookResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };

    const req = httpsRequest(
      {
        host: input.address,
        servername: input.url.hostname,
        port: input.url.port ? Number(input.url.port) : 443,
        path: `${input.url.pathname}${input.url.search}`,
        method: 'POST',
        headers: { ...input.headers, Host: input.url.hostname },
        timeout: TIMEOUT_MS,
        // Certificate identity is checked against the hostname the operator
        // registered, never against the IP we dialled.
        checkServerIdentity: (_host, cert) => checkServerIdentity(input.url.hostname, cert),
      },
      (res) => {
        // Read and discard a bounded amount so a subscriber cannot stream
        // gigabytes at us; the body is never used.
        let read = 0;
        res.on('data', (chunk: Buffer) => {
          read += chunk.byteLength;
          if (read > MAX_RESPONSE_BYTES) res.destroy();
        });
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          if (status >= 300 && status < 400) {
            // Following a redirect would re-introduce the hostname lookup this
            // whole function exists to avoid.
            finish({ ok: false, status, error: 'endpoint responded with a redirect' });
          } else if (status < 200 || status >= 300) {
            finish({ ok: false, status, error: `endpoint responded ${status}` });
          } else {
            finish({ ok: true, status });
          }
        });
        res.on('error', () => finish({ ok: false, status: res.statusCode, error: 'response stream failed' }));
      },
    );

    req.on('timeout', () => {
      req.destroy();
      finish({ ok: false, error: `endpoint did not respond within ${TIMEOUT_MS}ms` });
    });
    req.on('error', (err: Error) => finish({ ok: false, error: err.message.slice(0, 200) }));

    req.write(input.body);
    req.end();
  });
}
