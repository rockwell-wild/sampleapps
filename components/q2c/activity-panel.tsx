"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useState } from "react";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { apiFetch } from "@/lib/api/client";
import { MAX_NOTE_LENGTH, type ActivityEvent, type NoteKind } from "@/lib/notes/types";
import { useToasts } from "@/lib/q2c/toasts";

const fmt = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" });

/** Notes and a timeline of what happened to a record. `refreshKey` re-fetches after the page changes something. */
export function ActivityPanel({
  kind,
  id,
  refreshKey = 0,
}: {
  kind: NoteKind;
  id: string;
  refreshKey?: number;
}) {
  const [events, setEvents] = useState<ActivityEvent[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const push = useToasts((s) => s.push);
  const headingId = useId();
  const fieldId = useId();
  const q = `kind=${kind}&id=${encodeURIComponent(id)}`;

  const load = useCallback(
    () =>
      apiFetch<{ data: ActivityEvent[] }>(`/api/v1/activity?${q}`)
        .then((r) => {
          setEvents(r.data);
          setError(null);
        })
        .catch((e) => setError(e instanceof Error ? e.message : "Could not load activity")),
    [q],
  );
  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  async function add() {
    if (!body.trim() || busy) return;
    setBusy(true);
    try {
      await apiFetch("/api/v1/notes", { method: "POST", body: { kind, id, body } });
      setBody("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the note");
    } finally {
      setBusy(false);
    }
  }

  async function remove(noteId: string) {
    try {
      await apiFetch(`/api/v1/notes/${noteId}`, { method: "DELETE" });
      push({ message: "Note deleted." });
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not delete the note");
    }
  }

  return (
    <section
      aria-labelledby={headingId}
      className="rounded-2xl border border-border bg-card p-5"
      data-testid="activity-panel"
    >
      <h2 id={headingId} className="text-base font-semibold">
        Notes and activity
      </h2>
      <form
        className="mt-3 flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void add();
        }}
      >
        <label htmlFor={fieldId} className="sr-only">
          Add a note
        </label>
        <textarea
          id={fieldId}
          value={body}
          onChange={(e) => setBody(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void add();
            }
          }}
          maxLength={MAX_NOTE_LENGTH}
          rows={2}
          placeholder="Add a note. Ctrl or Cmd+Enter to save."
          className="w-full resize-y rounded-lg border border-border bg-card px-3 py-2 text-sm placeholder:text-muted-foreground"
        />
        <div className="flex justify-end">
          <Button type="submit" size="sm" disabled={busy || !body.trim()}>
            Add note
          </Button>
        </div>
      </form>
      {error ? (
        <p role="alert" className="mt-3 text-sm text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      {events === null ? (
        <p className="mt-4 text-sm text-muted-foreground">Loading</p>
      ) : (
        <ol className="mt-4 flex flex-col gap-3 border-l border-border pl-4">
          {events.map((e, i) => (
            <li key={`${e.at}-${e.type}-${i}`} className="relative text-sm">
              <span
                aria-hidden
                className="absolute -left-[21px] top-1.5 size-2 rounded-full bg-border"
              />
              {e.type === "note" ? (
                <div className="rounded-xl bg-muted px-3 py-2">
                  <p className="whitespace-pre-wrap break-words">{e.detail}</p>
                  <div className="mt-1 flex items-center justify-between text-xs text-muted-foreground">
                    <time dateTime={e.at}>{fmt.format(new Date(e.at))}</time>
                    <button
                      type="button"
                      onClick={() => void remove(e.noteId!)}
                      className="inline-flex items-center gap-1 rounded-full px-2 py-1 hover:bg-card"
                    >
                      <Trash2 aria-hidden className="size-3.5" />
                      <span className="sr-only">Delete note</span>
                      <span aria-hidden>Delete</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div>
                  <p>
                    {e.href ? (
                      <Link href={e.href} className="text-link underline-offset-2 hover:underline">
                        {e.title}
                      </Link>
                    ) : (
                      e.title
                    )}
                    {e.detail ? <span className="text-muted-foreground">, {e.detail}</span> : null}
                  </p>
                  <time dateTime={e.at} className="text-xs text-muted-foreground">
                    {fmt.format(new Date(e.at))}
                  </time>
                </div>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
