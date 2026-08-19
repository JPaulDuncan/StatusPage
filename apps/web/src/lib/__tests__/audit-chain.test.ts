import { describe, expect, it } from 'vitest';
import { chainHash } from '@/lib/audit';

const row = {
  id: 'aud_1',
  actorType: 'user',
  actorId: 'usr_1',
  actorLabel: 'ada@example.com',
  action: 'incident.create',
  targetType: 'incident',
  targetId: 'inc_1',
  outcome: 'success',
  ipHash: 'abc',
  userAgent: 'curl/8',
  metadata: '{"impact":"major"}',
};

describe('audit chain hashing', () => {
  it('is deterministic for the same inputs', () => {
    expect(chainHash('prev', row)).toBe(chainHash('prev', row));
  });

  it('changes when any field changes', () => {
    const baseline = chainHash('prev', row);
    for (const key of Object.keys(row) as Array<keyof typeof row>) {
      const tampered = { ...row, [key]: `${row[key]}-x` };
      expect(chainHash('prev', tampered), `field ${key} must affect the hash`).not.toBe(baseline);
    }
  });

  it('changes when the previous hash changes', () => {
    // This is what makes deleting a row detectable: the next row's recorded
    // prev_hash no longer matches what precedes it.
    expect(chainHash('prev-a', row)).not.toBe(chainHash('prev-b', row));
  });

  it('cannot be forged by shifting content between adjacent fields', () => {
    // A naive concatenation would give these the same digest.
    const a = { ...row, actorLabel: 'ada', action: 'x.incident.create' };
    const b = { ...row, actorLabel: 'adax', action: '.incident.create' };
    expect(chainHash('prev', a)).not.toBe(chainHash('prev', b));
  });

  it('produces a url-safe digest', () => {
    expect(chainHash(null, row)).toMatch(/^[A-Za-z0-9_-]+$/);
  });
});

describe('canonicalJson', () => {
  it('is independent of key order', async () => {
    const { canonicalJson } = await import('@/lib/audit');
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }));
  });

  it('matches what Postgres jsonb hands back after normalising', async () => {
    const { canonicalJson } = await import('@/lib/audit');
    // jsonb reorders keys and re-inserts spacing; canonicalising both sides has
    // to make those two representations agree, or every row reads as tampered.
    const written = canonicalJson({ name: 'k', scopes: ['a', 'b'], expires_at: null });
    const readBack = canonicalJson(JSON.parse('{"name": "k", "scopes": ["a", "b"], "expires_at": null}'));
    expect(readBack).toBe(written);
  });

  it('preserves array order, which is meaningful', async () => {
    const { canonicalJson } = await import('@/lib/audit');
    expect(canonicalJson({ s: ['a', 'b'] })).not.toBe(canonicalJson({ s: ['b', 'a'] }));
  });

  it('handles nesting and nulls', async () => {
    const { canonicalJson } = await import('@/lib/audit');
    expect(canonicalJson({ a: { z: null, y: [1, { q: true }] } })).toBe('{"a":{"y":[1,{"q":true}],"z":null}}');
  });
});
