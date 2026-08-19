/**
 * Character classes that are stripped from untrusted text.
 *
 * Collected in one module because these ranges are security-relevant and easy
 * to get subtly wrong: a class defined twice drifts, and the copy that drifts
 * is the one with the hole in it.
 *
 * Note the deliberate difference between the two exported helpers. Stored text
 * keeps tabs and newlines, because an incident body is prose and needs them.
 * A URL keeps nothing: whitespace inside a scheme is a bypass, not formatting.
 */

/** C0 and C1 control characters, except tab (09), newline (0A) and carriage return (0D). */
const CONTROL_CHARS = new RegExp('[\\u0000-\\u0008\\u000b\\u000c\\u000e-\\u001f\\u007f-\\u009f]', 'g');

/**
 * Bidirectional overrides and isolates. These let stored text render as
 * something different from what it says -- a neat way to make a status page
 * display the opposite of what an operator approved.
 */
const BIDI_CHARS = new RegExp('[\\u200e\\u200f\\u202a-\\u202e\\u2066-\\u2069]', 'g');

/** Everything up to and including space, plus DEL. Used only for URL scheme checks. */
export const URL_NOISE_CHARS = new RegExp('[\\u0000-\\u0020\\u007f]', 'g');

/**
 * Normalises free text for storage and display: NFC, with control and bidi
 * characters removed.
 *
 * Zero-width characters are deliberately *not* stripped here. They can hide
 * content from a human reviewer, but U+200D is load-bearing in emoji sequences
 * and U+200C in several scripts, so removing them from stored prose corrupts
 * legitimate text. The MCP server does strip them from the copies it feeds a
 * model, where nothing renders and the hiding risk dominates.
 */
export function stripUnsafeCharacters(text: string): string {
  return text.normalize('NFC').replace(CONTROL_CHARS, '').replace(BIDI_CHARS, '');
}
