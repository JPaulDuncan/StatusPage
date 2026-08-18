import { env } from '@/lib/env';

/**
 * Client IP resolution.
 *
 * `X-Forwarded-For` is attacker-controlled unless you know exactly how many
 * proxies appended to it. Trusting the leftmost entry -- the common mistake --
 * lets anyone rotate their apparent IP per request and walk straight through a
 * rate limiter. So the operator declares the hop count (`TRUSTED_PROXY_HOPS`)
 * and we index from the right; with 0 hops the header is ignored entirely.
 */
export function clientIp(request: Request): string | null {
  const hops = env().TRUSTED_PROXY_HOPS;

  if (hops > 0) {
    const xff = request.headers.get('x-forwarded-for');
    if (xff) {
      const parts = xff.split(',').map((s) => s.trim()).filter(Boolean);
      // The rightmost entry was appended by our own edge; step back `hops - 1`
      // more to reach the address that edge saw as the client.
      const idx = parts.length - hops;
      const candidate = parts[Math.max(0, idx)];
      if (candidate && isIpLiteral(candidate)) return candidate;
    }
    // Vercel and several CDNs set a single-value header that cannot be extended
    // by the client, which is strictly better than parsing XFF.
    const single =
      request.headers.get('x-real-ip') ??
      request.headers.get('cf-connecting-ip') ??
      request.headers.get('x-vercel-forwarded-for');
    if (single && isIpLiteral(single.trim())) return single.trim();
  }

  return null;
}

export function isIpLiteral(value: string): boolean {
  const v4 = /^(\d{1,3}\.){3}\d{1,3}$/;
  if (v4.test(value)) return value.split('.').every((o) => Number(o) <= 255);
  return /^[0-9a-fA-F:]+$/.test(value) && value.includes(':');
}

/** Minimal CIDR membership test for the optional admin IP allowlist. */
export function ipInCidr(ip: string, cidr: string): boolean {
  const [range, bitsRaw] = cidr.split('/');
  if (!range) return false;
  const bits = Number(bitsRaw ?? '32');
  if (!Number.isInteger(bits)) return false;
  const a = ipv4ToInt(ip);
  const b = ipv4ToInt(range);
  if (a === null || b === null) return ip === range; // IPv6: exact match only
  if (bits < 0 || bits > 32) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (a & mask) === (b & mask);
}

export function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let out = 0;
  for (const part of parts) {
    const n = Number(part);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    out = (out << 8) | n;
  }
  return out >>> 0;
}

export function ipAllowed(ip: string | null, allowlist: string | undefined): boolean {
  if (!allowlist || allowlist.trim() === '') return true;
  if (!ip) return false; // Fail closed: an allowlist you cannot evaluate denies.
  return allowlist
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)
    .some((cidr) => (cidr.includes('/') ? ipInCidr(ip, cidr) : ip === cidr));
}
