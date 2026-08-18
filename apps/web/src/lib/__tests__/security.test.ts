import { describe, expect, it } from 'vitest';
import { checkPasswordPolicy, hashPassword, needsRehash, verifyPassword } from '@/lib/auth/password';
import { safeHref } from '@/lib/security/markdown';
import { isPublicAddress } from '@/lib/security/ssrf';
import { ipAllowed, ipInCidr } from '@/lib/security/ip';
import { maskEmail, maskUrl, redactSecrets } from '@/lib/security/redact';
import { clampToRole, parseScopes } from '@/lib/auth/scopes';
import { safeText } from '@/lib/validation';

describe('password hashing', () => {
  it('round-trips a password and rejects the wrong one', async () => {
    const hash = await hashPassword('a-perfectly-fine-passphrase');
    expect(hash.startsWith('scrypt$')).toBe(true);
    await expect(verifyPassword('a-perfectly-fine-passphrase', hash)).resolves.toBe(true);
    await expect(verifyPassword('a-perfectly-fine-passphrasE', hash)).resolves.toBe(false);
  }, 20_000);

  it('produces a different hash for the same password', async () => {
    const a = await hashPassword('same-password-twice-over');
    const b = await hashPassword('same-password-twice-over');
    expect(a).not.toBe(b); // distinct salts
  }, 20_000);

  it('refuses a malformed or hostile stored hash', async () => {
    await expect(verifyPassword('x', 'not-a-hash')).resolves.toBe(false);
    await expect(verifyPassword('x', 'bcrypt$1$2$3$4$5')).resolves.toBe(false);
    // A tampered row must not be able to turn a login into a memory bomb.
    await expect(verifyPassword('x', 'scrypt$999999999$99$99$AAAA$AAAA')).resolves.toBe(false);
  });

  it('flags hashes made with weaker parameters', () => {
    expect(needsRehash('scrypt$1024$8$1$AAAA$AAAA')).toBe(true);
    expect(needsRehash('scrypt$32768$8$1$AAAA$AAAA')).toBe(false);
  });
});

describe('password policy', () => {
  it('requires length rather than composition', () => {
    expect(checkPasswordPolicy('Sh0rt!').ok).toBe(false);
    expect(checkPasswordPolicy('a long enough passphrase').ok).toBe(true);
  });

  it('rejects common passwords and self-referencing ones', () => {
    expect(checkPasswordPolicy('password1').ok).toBe(false);
    expect(checkPasswordPolicy('alice@example.com-hunter', ['alice@example.com']).ok).toBe(false);
    expect(checkPasswordPolicy('aaaaaaaaaaaaaaaa').ok).toBe(false);
  });
});

describe('safeHref', () => {
  it('permits http, https, mailto and same-origin paths', () => {
    expect(safeHref('https://example.com/x')).toBe('https://example.com/x');
    expect(safeHref('mailto:a@example.com')).toBe('mailto:a@example.com');
    expect(safeHref('/history')).toBe('/history');
  });

  it('drops script-bearing schemes, including obfuscated ones', () => {
    expect(safeHref('javascript:alert(1)')).toBeNull();
    expect(safeHref('JaVaScRiPt:alert(1)')).toBeNull();
    expect(safeHref('java\nscript:alert(1)')).toBeNull();
    expect(safeHref('java\tscript:alert(1)')).toBeNull();
    expect(safeHref('data:text/html,<script>alert(1)</script>')).toBeNull();
    expect(safeHref('vbscript:msgbox')).toBeNull();
    // Protocol-relative URLs would silently leave the origin.
    expect(safeHref('//evil.example/x')).toBeNull();
  });
});

describe('SSRF address classification', () => {
  it('blocks loopback, private, link-local and metadata addresses', () => {
    for (const address of ['127.0.0.1', '10.1.2.3', '192.168.0.1', '172.16.0.1', '169.254.169.254', '0.0.0.0', '100.64.0.1']) {
      expect(isPublicAddress(address)).toBe(false);
    }
  });

  it('blocks IPv6 loopback, unique-local and link-local', () => {
    for (const address of ['::1', 'fe80::1', 'fd00::1', 'fc00::1']) {
      expect(isPublicAddress(address)).toBe(false);
    }
  });

  it('sees through IPv4-mapped IPv6', () => {
    expect(isPublicAddress('::ffff:127.0.0.1')).toBe(false);
    expect(isPublicAddress('::ffff:8.8.8.8')).toBe(true);
  });

  it('permits ordinary public addresses', () => {
    expect(isPublicAddress('8.8.8.8')).toBe(true);
    expect(isPublicAddress('2606:4700::1111')).toBe(true);
  });
});

describe('IP allowlisting', () => {
  it('matches CIDR ranges', () => {
    expect(ipInCidr('10.0.0.5', '10.0.0.0/8')).toBe(true);
    expect(ipInCidr('11.0.0.5', '10.0.0.0/8')).toBe(false);
    expect(ipInCidr('192.168.1.20', '192.168.1.0/24')).toBe(true);
  });

  it('allows everything when no allowlist is configured', () => {
    expect(ipAllowed(null, undefined)).toBe(true);
    expect(ipAllowed(null, '')).toBe(true);
  });

  it('fails closed when the allowlist cannot be evaluated', () => {
    // An unattributable request must not slip past a configured allowlist.
    expect(ipAllowed(null, '10.0.0.0/8')).toBe(false);
    expect(ipAllowed('10.0.0.1', '10.0.0.0/8')).toBe(true);
    expect(ipAllowed('11.0.0.1', '10.0.0.0/8')).toBe(false);
  });
});

describe('redaction', () => {
  it('masks emails and URLs', () => {
    expect(maskEmail('alice@example.com')).toBe('a****@example.com');
    expect(maskUrl('https://hooks.example.com/a/b?token=x')).toBe('https://hooks.example.com/...');
  });

  it('strips API keys out of free text', () => {
    const key = `spk_abcdefghijkl_${'A'.repeat(43)}`;
    expect(redactSecrets(`failed with ${key}`)).toBe('failed with spk_[redacted]');
    expect(redactSecrets('postgres://user:pw@host/db')).toContain('[redacted]');
  });
});

describe('scopes', () => {
  it('drops unknown scope strings instead of trusting them', () => {
    expect(parseScopes(['incidents:read', 'not-a-scope', 'incidents:read'])).toEqual(['incidents:read']);
  });

  it('never lets a key exceed the authority of the role that minted it', () => {
    expect(clampToRole(['audit:read', 'incidents:write'], 'editor')).toEqual(['incidents:write']);
    expect(clampToRole(['audit:read'], 'owner')).toEqual(['audit:read']);
  });
});

describe('safeText', () => {
  const schema = safeText(100);
  const NUL = String.fromCharCode(0x00);
  const RLO = String.fromCharCode(0x202e); // right-to-left override

  it('strips control characters and bidi overrides', () => {
    expect(schema.parse(`hello${NUL}world`)).toBe('helloworld');
    // U+202E flips rendering direction: stored text and displayed text diverge,
    // which is a neat way to publish something other than what was approved.
    expect(schema.parse(`safe${RLO}txet`)).toBe('safetxet');
  });

  it('keeps ordinary punctuation and newlines', () => {
    expect(schema.parse('Line one\nLine two - "quoted"')).toBe('Line one\nLine two - "quoted"');
  });

  it('rejects text that is empty after normalisation', () => {
    expect(schema.safeParse(`  ${NUL} `).success).toBe(false);
  });
});
