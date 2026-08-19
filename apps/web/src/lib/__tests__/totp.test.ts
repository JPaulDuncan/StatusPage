import { describe, expect, it } from 'vitest';
import {
  base32Decode,
  base32Encode,
  currentStep,
  generateCode,
  generateRecoveryCode,
  generateTotpSecret,
  normaliseRecoveryCode,
  otpauthUri,
  verifyCode,
} from '@/lib/auth/totp';

// RFC 6238 Appendix B, SHA-1: the ASCII secret "12345678901234567890".
const RFC_SECRET = base32Encode(Buffer.from('12345678901234567890', 'ascii'));

describe('base32', () => {
  it('round-trips arbitrary bytes', () => {
    for (const sample of ['', 'a', 'ab', 'abc', 'abcd', 'abcde', 'hello world']) {
      const buf = Buffer.from(sample, 'utf8');
      expect(base32Decode(base32Encode(buf)).equals(buf)).toBe(true);
    }
  });

  it('matches the RFC 4648 alphabet', () => {
    expect(base32Encode(Buffer.from('12345678901234567890', 'ascii'))).toBe('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ');
  });

  it('tolerates the spacing and padding people paste back', () => {
    const secret = generateTotpSecret();
    const messy = `${secret.slice(0, 4)} ${secret.slice(4, 8)}  ${secret.slice(8)}==`;
    expect(base32Decode(messy).equals(base32Decode(secret))).toBe(true);
  });

  it('rejects characters outside the alphabet', () => {
    expect(() => base32Decode('01890!')).toThrow(/base32/);
  });
});

describe('generateCode against the RFC 6238 test vectors', () => {
  // The RFC publishes 8-digit codes; a 6-digit code is the low six digits of
  // the same truncation, so these are the same vectors.
  const VECTORS: Array<[number, string]> = [
    [59, '287082'],
    [1111111109, '081804'],
    [1111111111, '050471'],
    [1234567890, '005924'],
    [2000000000, '279037'],
    [20000000000, '353130'],
  ];

  for (const [unixTime, expected] of VECTORS) {
    it(`T=${unixTime} produces ${expected}`, () => {
      expect(generateCode(RFC_SECRET, Math.floor(unixTime / 30))).toBe(expected);
    });
  }
});

describe('verifyCode', () => {
  const secret = generateTotpSecret();
  const now = 1_700_000_000_000;

  it('accepts the current code', () => {
    const code = generateCode(secret, currentStep(now));
    expect(verifyCode(secret, code, { atMs: now }).valid).toBe(true);
  });

  it('accepts one step of clock skew either side', () => {
    for (const offset of [-1, 1]) {
      const code = generateCode(secret, currentStep(now) + offset);
      expect(verifyCode(secret, code, { atMs: now }).valid).toBe(true);
    }
  });

  it('rejects codes outside the skew window', () => {
    for (const offset of [-2, 2, 10]) {
      const code = generateCode(secret, currentStep(now) + offset);
      expect(verifyCode(secret, code, { atMs: now }).valid).toBe(false);
    }
  });

  it('refuses to reuse a code that has already been accepted', () => {
    // The replay guard. Without it a code shoulder-surfed or captured by a
    // phishing proxy stays usable for up to 90 seconds.
    const step = currentStep(now);
    const code = generateCode(secret, step);

    const first = verifyCode(secret, code, { atMs: now });
    expect(first).toEqual({ valid: true, step });

    const replay = verifyCode(secret, code, { atMs: now, lastUsedStep: first.step });
    expect(replay.valid).toBe(false);
  });

  it('also refuses an older still-in-window code after a newer one is used', () => {
    const step = currentStep(now);
    const previous = generateCode(secret, step - 1);
    expect(verifyCode(secret, previous, { atMs: now, lastUsedStep: step }).valid).toBe(false);
  });

  it('rejects anything that is not six digits', () => {
    for (const bad of ['', '12345', '1234567', 'abcdef', '12 34 56 78', '-12345']) {
      expect(verifyCode(secret, bad, { atMs: now }).valid).toBe(false);
    }
  });

  it('rejects a code generated from a different secret', () => {
    const other = generateTotpSecret();
    const code = generateCode(other, currentStep(now));
    expect(verifyCode(secret, code, { atMs: now }).valid).toBe(false);
  });
});

describe('otpauthUri', () => {
  it('carries everything an authenticator needs', () => {
    const uri = otpauthUri({ secret: 'ABCDEFGH', account: 'ada@example.com', issuer: 'Meridian Status' });
    const parsed = new URL(uri);
    expect(parsed.protocol).toBe('otpauth:');
    expect(parsed.searchParams.get('secret')).toBe('ABCDEFGH');
    expect(parsed.searchParams.get('issuer')).toBe('Meridian Status');
    expect(parsed.searchParams.get('digits')).toBe('6');
    expect(parsed.searchParams.get('period')).toBe('30');
    expect(decodeURIComponent(parsed.pathname)).toContain('ada@example.com');
  });
});

describe('recovery codes', () => {
  it('are unguessable and distinct', () => {
    const codes = new Set(Array.from({ length: 500 }, () => generateRecoveryCode()));
    expect(codes.size).toBe(500);
  });

  it('normalise the way a person would retype them', () => {
    const code = generateRecoveryCode();
    expect(normaliseRecoveryCode(code.toLowerCase())).toBe(normaliseRecoveryCode(code));
    expect(normaliseRecoveryCode(code.replace(/-/g, ' '))).toBe(normaliseRecoveryCode(code));
  });
});
