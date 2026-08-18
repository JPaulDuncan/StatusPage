import { randomBytes } from 'node:crypto';

/**
 * Opaque, prefixed identifiers: `inc_4k7q2m9x...`.
 *
 * Prefixes make an id self-describing in logs and API payloads, and the random
 * suffix means object ids are neither guessable nor countable. 16 bytes of
 * CSPRNG output is 128 bits of entropy -- enough that an id is itself
 * unguessable, though never enough on its own to authorise access.
 */
const ALPHABET = '0123456789abcdefghjkmnpqrstvwxyz'; // Crockford base32: no i/l/o/u

export type IdPrefix =
  | 'page'
  | 'usr'
  | 'ses'
  | 'key'
  | 'grp'
  | 'cmp'
  | 'evt'
  | 'inc'
  | 'upd'
  | 'sub'
  | 'dlv'
  | 'aud';

export function newId(prefix: IdPrefix, bytes = 16): string {
  const buf = randomBytes(bytes);
  let out = '';
  for (const byte of buf) out += ALPHABET[byte % ALPHABET.length];
  return `${prefix}_${out}`;
}

/** Short, human-quotable incident shortlink (`sl_x7f2k9`). */
export function newShortlink(): string {
  return `sl_${newId('inc', 5).split('_')[1]}`;
}

const ID_RE = /^[a-z]{3,4}_[0-9a-hjkmnp-tv-z]{5,40}$/;

/** Cheap shape check so a malformed id becomes a 400 instead of a database round trip. */
export function looksLikeId(value: string, prefix?: IdPrefix): boolean {
  if (!ID_RE.test(value)) return false;
  return prefix ? value.startsWith(`${prefix}_`) : true;
}
