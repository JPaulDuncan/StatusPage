import { lookup } from 'node:dns/promises';
import { env } from '@/lib/env';
import { ipv4ToInt } from './ip';

/**
 * SSRF guard for operator-supplied webhook URLs.
 *
 * A status page invites its users to register a callback URL, which turns the
 * server into a willing HTTP client aimed wherever they point it -- cloud
 * metadata endpoints (169.254.169.254), internal admin panels, localhost.
 *
 * The guard is three checks: scheme, hostname literal, and resolved addresses.
 * Resolution matters because `evil.example.com` can simply have an A record of
 * 127.0.0.1.
 *
 * The resolved addresses are returned rather than discarded, and the caller
 * connects to one of them directly. That is what closes the DNS-rebinding
 * window: if the hostname were handed to an HTTP client instead, a second
 * lookup would happen between this check and the connection, and a record the
 * attacker controls can answer differently each time.
 */

const BLOCKED_V4_CIDRS = [
  '0.0.0.0/8',        // "this network"
  '10.0.0.0/8',       // RFC1918
  '100.64.0.0/10',    // CGNAT
  '127.0.0.0/8',      // loopback
  '169.254.0.0/16',   // link-local, incl. cloud metadata
  '172.16.0.0/12',    // RFC1918
  '192.0.0.0/24',     // IETF protocol assignments
  '192.0.2.0/24',     // TEST-NET-1
  '192.168.0.0/16',   // RFC1918
  '198.18.0.0/15',    // benchmarking
  '198.51.100.0/24',  // TEST-NET-2
  '203.0.113.0/24',   // TEST-NET-3
  '224.0.0.0/4',      // multicast
  '240.0.0.0/4',      // reserved
];

export interface UrlCheckResult {
  ok: boolean;
  reason?: string;
  addresses?: string[];
}

export async function assertPublicHttpUrl(rawUrl: string): Promise<UrlCheckResult> {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    return { ok: false, reason: 'not a valid absolute URL' };
  }

  if (url.protocol !== 'https:') {
    return { ok: false, reason: 'only https:// endpoints are accepted' };
  }
  if (url.username || url.password) {
    return { ok: false, reason: 'credentials in the URL are not accepted' };
  }
  if (url.port && !['', '443'].includes(url.port)) {
    return { ok: false, reason: 'only the default https port is accepted' };
  }

  const host = url.hostname.replace(/^\[|\]$/g, '');
  if (host.toLowerCase().endsWith('.local') || host.toLowerCase() === 'localhost') {
    return { ok: false, reason: 'internal hostnames are not accepted' };
  }

  // Resolution happens even when private targets are permitted, because the
  // caller pins its connection to the address returned here. Skipping it would
  // hand the hostname back to the HTTP client and reopen the second lookup this
  // check exists to eliminate.
  let addresses: string[];
  try {
    const records = await lookup(host, { all: true, verbatim: true });
    addresses = records.map((r) => r.address);
  } catch {
    return { ok: false, reason: 'hostname does not resolve' };
  }
  if (addresses.length === 0) return { ok: false, reason: 'hostname does not resolve' };

  if (env().ALLOW_PRIVATE_WEBHOOK_TARGETS) return { ok: true, addresses };

  for (const address of addresses) {
    if (!isPublicAddress(address)) {
      return { ok: false, reason: 'hostname resolves to a non-public address' };
    }
  }
  return { ok: true, addresses };
}

export function isPublicAddress(address: string): boolean {
  const v4 = ipv4ToInt(address);
  if (v4 !== null) {
    return !BLOCKED_V4_CIDRS.some((cidr) => inCidr(v4, cidr));
  }
  const lower = address.toLowerCase();
  if (lower === '::' || lower === '::1') return false;
  if (lower.startsWith('fe80')) return false;           // link-local
  if (lower.startsWith('fc') || lower.startsWith('fd')) return false; // unique-local
  if (lower.startsWith('ff')) return false;             // multicast
  // IPv4-mapped (::ffff:a.b.c.d) must be judged by its embedded v4 address.
  const mapped = /::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/i.exec(address);
  if (mapped?.[1]) return isPublicAddress(mapped[1]);
  return true;
}

function inCidr(ipInt: number, cidr: string): boolean {
  const [range, bitsRaw] = cidr.split('/');
  const base = ipv4ToInt(range ?? '');
  const bits = Number(bitsRaw);
  if (base === null || !Number.isInteger(bits)) return false;
  const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
  return (ipInt & mask) === (base & mask);
}
