import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/**
 * TOTP (RFC 6238) on top of HOTP (RFC 4226), implemented against node:crypto.
 *
 * Written out rather than pulled from npm for the same reason the password
 * hasher is: this is the code that decides whether someone gets in, it is about
 * ninety lines, and every dependency on the authentication path is a dependency
 * that can be compromised into an authentication bypass.
 *
 * SHA-1 is not a mistake here. RFC 6238 specifies it, every authenticator app
 * implements it, and the security of HOTP rests on HMAC's resistance to
 * forgery rather than on collision resistance -- HMAC-SHA1 remains sound. The
 * alternative is a secret half the apps in the world cannot scan.
 */

const DIGITS = 6;
const STEP_SECONDS = 30;
const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** 160 bits, matching the HMAC-SHA1 block the secret feeds. */
export function generateTotpSecret(): string {
  return base32Encode(randomBytes(20));
}

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Buffer {
  // Authenticator apps show the secret in groups; people paste it back with the
  // spaces and the padding still in it.
  const cleaned = input.toUpperCase().replace(/[\s=]/g, '');
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    if (index === -1) throw new Error('secret is not valid base32');
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

/** The time step a moment falls in. Exposed so callers can record replay state. */
export function currentStep(atMs: number = Date.now()): number {
  return Math.floor(atMs / 1000 / STEP_SECONDS);
}

export function generateCode(secret: string, step: number): string {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));

  const digest = createHmac('sha1', base32Decode(secret)).update(counter).digest();
  // Dynamic truncation, RFC 4226 section 5.3.
  const offset = (digest[digest.length - 1] as number) & 0x0f;
  const binary =
    (((digest[offset] as number) & 0x7f) << 24) |
    (((digest[offset + 1] as number) & 0xff) << 16) |
    (((digest[offset + 2] as number) & 0xff) << 8) |
    ((digest[offset + 3] as number) & 0xff);

  return (binary % 10 ** DIGITS).toString().padStart(DIGITS, '0');
}

export interface TotpVerification {
  valid: boolean;
  /** The step the code belongs to; store it to stop the same code being reused. */
  step?: number;
}

/**
 * Verifies a code against the steps around `atMs`.
 *
 * `lastUsedStep` is what closes the replay window. A TOTP code is valid for a
 * whole step, and allowing one step of skew either side stretches that to
 * ninety seconds -- long enough for a code read over a shoulder, or captured by
 * a phishing proxy, to be used a second time. Refusing any step at or below the
 * last accepted one makes every code single-use.
 */
export function verifyCode(
  secret: string,
  code: string,
  options: { atMs?: number; window?: number; lastUsedStep?: number | null } = {},
): TotpVerification {
  const cleaned = code.replace(/\s/g, '');
  if (!/^\d{6}$/.test(cleaned)) return { valid: false };

  const window = options.window ?? 1;
  const centre = currentStep(options.atMs ?? Date.now());

  for (let offset = -window; offset <= window; offset++) {
    const step = centre + offset;
    if (options.lastUsedStep != null && step <= options.lastUsedStep) continue;
    if (constantTimeEqual(generateCode(secret, step), cleaned)) return { valid: true, step };
  }
  return { valid: false };
}

function constantTimeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a, 'utf8');
  const bb = Buffer.from(b, 'utf8');
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}

/**
 * The otpauth:// URI an authenticator app scans or imports.
 *
 * The label carries the issuer twice (in the path and as a parameter) because
 * that is what the de-facto spec requires for the app to group the entry
 * correctly.
 */
export function otpauthUri(input: { secret: string; account: string; issuer: string }): string {
  const label = `${encodeURIComponent(input.issuer)}:${encodeURIComponent(input.account)}`;
  const params = new URLSearchParams({
    secret: input.secret,
    issuer: input.issuer,
    algorithm: 'SHA1',
    digits: String(DIGITS),
    period: String(STEP_SECONDS),
  });
  return `otpauth://totp/${label}?${params.toString()}`;
}

/** Grouped into fours so it can be read off a screen and typed without losing your place. */
export function formatSecretForDisplay(secret: string): string {
  return secret.replace(/(.{4})/g, '$1 ').trim();
}

/**
 * Recovery codes. Twenty characters of base32 is ~93 bits -- far beyond
 * guessing, and still short enough to write on paper.
 */
export function generateRecoveryCode(): string {
  const raw = base32Encode(randomBytes(13)).slice(0, 20);
  return `${raw.slice(0, 5)}-${raw.slice(5, 10)}-${raw.slice(10, 15)}-${raw.slice(15, 20)}`;
}

export function normaliseRecoveryCode(code: string): string {
  return code.toUpperCase().replace(/[^A-Z2-7]/g, '');
}
