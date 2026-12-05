"use client";

import Link from "next/link";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { ALLOWED_ELEMENTS, safeHref } from "@/lib/chat/markdown-policy";

/**
 * The assistant's answers as a small, safe markdown subset (see lib/chat/markdown-policy.ts for what
 * is allowed and why). Raw HTML in the text is never rendered, and only same-origin app links survive.
 */
const components: Components = {
  a: ({ href, children }) => {
    const to = safeHref(href);
    return to ? (
      <Link href={to} className="text-link underline underline-offset-2">
        {children}
      </Link>
    ) : (
      <span>{children}</span>
    );
  },
  ul: ({ children }) => <ul className="ml-5 list-disc space-y-0.5">{children}</ul>,
  ol: ({ children }) => <ol className="ml-5 list-decimal space-y-0.5">{children}</ol>,
  code: ({ children }) => (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{children}</code>
  ),
  pre: ({ children }) => (
    <pre className="overflow-x-auto rounded-md bg-muted p-2 text-xs [&>code]:bg-transparent [&>code]:p-0">
      {children}
    </pre>
  ),
  // A wide table scrolls inside the bubble instead of pushing the drawer sideways.
  table: ({ children }) => (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Table">
      <table className="w-full border-collapse text-xs">{children}</table>
    </div>
  ),
  // `style` carries the column alignment from the markdown (`--:` right-aligns money columns).
  th: ({ children, style }) => (
    <th className="border-b border-border px-2 py-1 text-left font-semibold" style={style}>
      {children}
    </th>
  ),
  td: ({ children, style }) => (
    <td className="border-b border-border px-2 py-1 align-top" style={style}>
      {children}
    </td>
  ),
};

export function AssistantMarkdown({ text }: { text: string }) {
  return (
    <div className="grid gap-2 break-words" data-testid="chat-markdown">
      <Markdown
        remarkPlugins={[remarkGfm]}
        allowedElements={[...ALLOWED_ELEMENTS]}
        unwrapDisallowed
        skipHtml
        urlTransform={(url) => safeHref(url) ?? ""}
        components={components}
      >
        {text}
      </Markdown>
    </div>
  );
}
