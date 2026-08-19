import type { ReactNode } from 'react';
import { URL_NOISE_CHARS } from './characters';

/**
 * A deliberately tiny Markdown subset, rendered straight to React elements.
 *
 * Incident bodies are attacker-adjacent text: they are written by operators,
 * but they are also written by API clients and by MCP tools driven by a model
 * that may be reading attacker-controlled input. Nothing here ever produces
 * raw HTML, so `dangerouslySetInnerHTML` does not appear in this codebase and
 * stored XSS has no path to the public page.
 *
 * Supported: paragraphs, line breaks, `- ` lists, **bold**, _italic_, `code`,
 * and [links](https://...) whose scheme is http(s) or mailto.
 */

const INLINE_RE = /(\*\*[^*]+\*\*|_[^_]+_|`[^`]+`|\[[^\]]+\]\([^)\s]+\))/g;

export function renderMarkdown(source: string): ReactNode {
  const blocks = source.replace(/\r\n/g, '\n').split(/\n{2,}/);
  return blocks.map((block, i) => {
    const lines = block.split('\n');
    if (lines.length > 0 && lines.every((l) => /^\s*[-*]\s+/.test(l))) {
      return (
        <ul key={i}>
          {lines.map((line, j) => (
            <li key={j}>{renderInline(line.replace(/^\s*[-*]\s+/, ''))}</li>
          ))}
        </ul>
      );
    }
    return (
      <p key={i}>
        {lines.map((line, j) => (
          <span key={j}>
            {renderInline(line)}
            {j < lines.length - 1 ? <br /> : null}
          </span>
        ))}
      </p>
    );
  });
}

function renderInline(text: string): ReactNode[] {
  const parts = text.split(INLINE_RE).filter((p) => p !== undefined && p !== '');
  return parts.map((part, i) => {
    if (/^\*\*[^*]+\*\*$/.test(part)) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (/^_[^_]+_$/.test(part)) return <em key={i}>{part.slice(1, -1)}</em>;
    if (/^`[^`]+`$/.test(part)) return <code key={i}>{part.slice(1, -1)}</code>;

    const link = /^\[([^\]]+)\]\(([^)\s]+)\)$/.exec(part);
    if (link) {
      const [, label, href] = link as unknown as [string, string, string];
      const safe = safeHref(href);
      if (!safe) return <span key={i}>{label}</span>;
      return (
        // noopener/noreferrer: the target is untrusted, and window.opener is a
        // tab-hijacking primitive.
        <a key={i} href={safe} rel="noopener noreferrer nofollow" target="_blank">
          {label}
        </a>
      );
    }
    return <span key={i}>{part}</span>;
  });
}

/**
 * Scheme allowlist. Anything not explicitly permitted -- `javascript:`,
 * `data:`, `vbscript:`, and every scheme invented after this was written --
 * is dropped and the link degrades to plain text.
 */
export function safeHref(href: string): string | null {
  // Strip control characters and whitespace first: a scheme split across a
  // newline ("java" + newline + "script:") is a classic bypass that browsers
  // helpfully normalise back into something executable.
  const cleaned = href.trim().replace(URL_NOISE_CHARS, '');
  if (/^(https?:|mailto:)/i.test(cleaned)) {
    try {
      return new URL(cleaned).toString();
    } catch {
      return null;
    }
  }
  if (cleaned.startsWith('/') && !cleaned.startsWith('//')) return cleaned;
  return null;
}
