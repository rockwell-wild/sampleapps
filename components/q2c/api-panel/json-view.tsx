import { tokenizeJson, type JsonTokenType } from "@/lib/api/log-format";

const CLASS: Record<JsonTokenType, string> = {
  key: "text-[var(--json-key)]",
  string: "text-[var(--json-string)]",
  number: "text-[var(--json-number)]",
  boolean: "text-[var(--json-keyword)]",
  null: "text-[var(--json-keyword)]",
  text: "",
};

/** Syntax-highlighted, scrollable JSON. Focusable so keyboard users can scroll it. */
export function JsonView({ value, label }: { value: unknown; label: string }) {
  const tokens = tokenizeJson(value);
  return (
    <pre
      tabIndex={0}
      aria-label={label}
      className="max-h-72 overflow-auto rounded-md border border-border bg-muted p-2 font-mono text-xs leading-relaxed"
      data-testid="json-view"
    >
      <code>
        {tokens.map((t, i) =>
          t.type === "text" ? (
            t.text
          ) : (
            <span key={i} className={CLASS[t.type]} data-token={t.type}>
              {t.text}
            </span>
          ),
        )}
      </code>
    </pre>
  );
}
