import Link from "next/link";
import Markdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";

/**
 * The deal desk write-up, rendered on the server from `docs/deal-desk-agent.md`. Raw HTML in the file is
 * never rendered; links to this site stay in the app and others open in a new tab.
 */
const components: Components = {
  h1: ({ children }) => <h1 className="text-2xl font-semibold tracking-tight">{children}</h1>,
  h2: ({ children }) => <h2 className="mt-8 text-xl font-semibold">{children}</h2>,
  p: ({ children }) => <p className="text-sm leading-relaxed">{children}</p>,
  ul: ({ children }) => <ul className="ml-5 list-disc space-y-1 text-sm">{children}</ul>,
  ol: ({ children }) => <ol className="ml-5 list-decimal space-y-1 text-sm">{children}</ol>,
  a: ({ href, children }) =>
    href?.startsWith("/") ? (
      <Link href={href} className="text-link underline underline-offset-2">
        {children}
      </Link>
    ) : (
      <a
        href={href}
        className="text-link underline underline-offset-2"
        rel="noreferrer"
        target="_blank"
      >
        {children}
      </a>
    ),
  code: ({ children }) => (
    <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{children}</code>
  ),
  pre: ({ children }) => (
    <pre
      className="overflow-x-auto rounded-md bg-muted p-3 text-xs leading-snug [&>code]:bg-transparent [&>code]:p-0"
      tabIndex={0}
      aria-label="Architecture diagram"
    >
      {children}
    </pre>
  ),
  table: ({ children }) => (
    <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Results table">
      <table className="w-full border-collapse text-xs">{children}</table>
    </div>
  ),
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

export function WriteUp({ text }: { text: string | null }) {
  return (
    <>
      <Breadcrumbs
        items={[
          { label: "Quote-to-Cash", href: "/quote-to-cash" },
          { label: "Evals", href: "/quote-to-cash/evals" },
          { label: "Write-up" },
        ]}
      />
      <article className="mt-2 grid max-w-3xl min-w-0 gap-3 break-words" data-testid="write-up">
        {text ? (
          <Markdown remarkPlugins={[remarkGfm]} skipHtml components={components}>
            {text}
          </Markdown>
        ) : (
          <p className="text-sm text-muted-foreground">The write-up is not available.</p>
        )}
      </article>
    </>
  );
}
