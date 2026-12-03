import type { FieldChange } from "@/lib/history";

const when = (iso: string) => iso.slice(0, 16).replace("T", " ");

/** Field level change history for a record: what changed, from what to what, when and by whom. */
export function HistoryPanel({ history }: { history?: FieldChange[] }) {
  const rows = [...(history ?? [])].reverse();
  return (
    <details className="rounded-2xl border border-border bg-card p-5" data-testid="field-history">
      <summary className="cursor-pointer text-lg font-semibold">
        Field history
        <span className="ml-2 text-sm font-normal text-muted-foreground">({rows.length})</span>
      </summary>
      {rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted-foreground">
          No field has been changed yet. Edits to this record are listed here with the old and new
          value.
        </p>
      ) : (
        <div
          className="mt-3 max-h-80 overflow-auto"
          role="region"
          aria-label="Field history, scrollable"
          tabIndex={0}
        >
          <table className="w-full text-left text-xs">
            <caption className="sr-only">Changes to this record, newest first</caption>
            <thead>
              <tr className="border-b border-border text-muted-foreground">
                <th scope="col" className="py-1 pr-2 font-medium">
                  When
                </th>
                <th scope="col" className="py-1 pr-2 font-medium">
                  Field
                </th>
                <th scope="col" className="py-1 pr-2 font-medium">
                  From
                </th>
                <th scope="col" className="py-1 pr-2 font-medium">
                  To
                </th>
                <th scope="col" className="py-1 font-medium">
                  By
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((h, i) => (
                <tr key={`${h.at}-${i}`} className="border-b border-border align-top">
                  <td className="whitespace-nowrap py-1.5 pr-2 text-muted-foreground">
                    {when(h.at)}
                  </td>
                  <td className="py-1.5 pr-2 font-medium">{h.field}</td>
                  <td className="py-1.5 pr-2 text-muted-foreground">{h.from ?? "empty"}</td>
                  <td className="py-1.5 pr-2">{h.to ?? "empty"}</td>
                  <td className="py-1.5">{h.by}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </details>
  );
}
