/**
 * What the assistant's markdown may turn into. The model's text is untrusted (it can echo record text,
 * which can echo anything), so rendering is an allowlist, not a blocklist:
 *
 * - Elements: paragraphs, bold, italics, strikethrough, lists, inline and block code, tables, line
 *   breaks, and links. Anything else (headings, images, raw HTML, blockquotes, rules) is unwrapped to
 *   its plain text or dropped.
 * - Links: only same-origin paths inside the app (`/quote-to-cash/...`), so the assistant can point at
 *   a record it just changed. Absolute URLs, protocol-relative URLs, `javascript:`, `data:` and
 *   everything else render as plain text with no link.
 *
 * The renderer builds React elements (no innerHTML), so the Content-Security-Policy needs no change.
 */
export const ALLOWED_ELEMENTS = [
  "p",
  "strong",
  "em",
  "del",
  "ul",
  "ol",
  "li",
  "code",
  "pre",
  "table",
  "thead",
  "tbody",
  "tr",
  "th",
  "td",
  "br",
  "a",
] as const;

const APP_PATH =
  /^\/quote-to-cash(?:\/[A-Za-z0-9_-]+)*\/?(?:\?[A-Za-z0-9_=&-]*)?(?:#[A-Za-z0-9_-]*)?$/;

/** The href to render, or null when the link must be shown as plain text. */
export function safeHref(href: string | null | undefined): string | null {
  if (!href) return null;
  const h = href.trim();
  return APP_PATH.test(h) ? h : null;
}
