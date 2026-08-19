import { describe, expect, it } from 'vitest';
import { stripUnsafeCharacters } from '@/lib/security/characters';
import { bearerToken, hasAuthorizationHeader } from '@/lib/http/authorization';
import { postgresSsl } from '@/db/ssl';
import { describeError, ApiClientError } from '@/app/errors';

/**
 * These helpers are each used from several call sites, so a regression here is
 * a regression everywhere. That is the point of consolidating them, and the
 * reason they are worth testing directly.
 */

describe('stripUnsafeCharacters', () => {
  const NUL = String.fromCharCode(0x00);
  const RLO = String.fromCharCode(0x202e);
  const ZWJ = String.fromCharCode(0x200d);

  it('removes control characters but keeps tabs and newlines', () => {
    expect(stripUnsafeCharacters(`a${NUL}b`)).toBe('ab');
    expect(stripUnsafeCharacters('one\ttwo\nthree')).toBe('one\ttwo\nthree');
  });

  it('removes bidirectional overrides', () => {
    expect(stripUnsafeCharacters(`safe${RLO}txet`)).toBe('safetxet');
  });

  it('preserves zero-width joiners so emoji survive', () => {
    // U+200D is load-bearing in emoji sequences; stripping it would silently
    // corrupt an incident body that contains one.
    const family = `\u{1F468}${ZWJ}\u{1F469}${ZWJ}\u{1F467}`;
    expect(stripUnsafeCharacters(family)).toBe(family);
  });

  it('normalises to NFC', () => {
    expect(stripUnsafeCharacters('é')).toBe('é');
  });
});

describe('bearerToken', () => {
  const withHeader = (value: string) => new Request('https://example.test/', { headers: { authorization: value } });

  it('extracts a well-formed token', () => {
    expect(bearerToken(withHeader('Bearer abc123'))).toBe('abc123');
  });

  it('accepts any capitalisation of the scheme', () => {
    expect(bearerToken(withHeader('bearer abc123'))).toBe('abc123');
    expect(bearerToken(withHeader('BEARER abc123'))).toBe('abc123');
  });

  it('rejects other schemes and malformed values', () => {
    expect(bearerToken(withHeader('Basic abc123'))).toBeNull();
    expect(bearerToken(withHeader('Bearer'))).toBeNull();
    expect(bearerToken(withHeader('Bearer a b'))).toBeNull();
    expect(bearerToken(new Request('https://example.test/'))).toBeNull();
  });

  it('distinguishes "no header" from "unparseable header"', () => {
    // The guard relies on this: a malformed header is a 401, not a silent
    // downgrade to anonymous.
    expect(hasAuthorizationHeader(new Request('https://example.test/'))).toBe(false);
    expect(hasAuthorizationHeader(withHeader('nonsense'))).toBe(true);
  });
});

describe('postgresSsl', () => {
  it('verifies certificates only when asked to require TLS', () => {
    expect(postgresSsl('require')).toEqual({ rejectUnauthorized: true });
    expect(postgresSsl('no-verify')).toEqual({ rejectUnauthorized: false });
  });

  it('defaults to no TLS rather than to unverified TLS', () => {
    expect(postgresSsl('disable')).toBeUndefined();
    expect(postgresSsl(undefined)).toBeUndefined();
    expect(postgresSsl('nonsense')).toBeUndefined();
  });
});

describe('describeError', () => {
  it('prefers the actionable field-level message', () => {
    const err = new ApiClientError('One or more fields are invalid.', 422, [
      { field: 'scheduled_until', message: 'must be after scheduled_for' },
    ]);
    expect(describeError(err, 'fallback')).toBe('must be after scheduled_for');
  });

  it('falls back to the summary when there are no field errors', () => {
    expect(describeError(new ApiClientError('Too many requests.', 429), 'fallback')).toBe('Too many requests.');
  });

  it('never leaks a non-API error to the user', () => {
    expect(describeError(new TypeError('fetch failed: ECONNREFUSED 10.0.0.5:5432'), 'Could not reach the server.')).toBe(
      'Could not reach the server.',
    );
  });
});
