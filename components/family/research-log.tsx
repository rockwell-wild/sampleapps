"use client";

import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { LIMITS } from "@/lib/family/types";

export function ResearchLog({
  log,
  onChange,
}: {
  log: Array<{ date: string; text: string }>;
  onChange: (l: Array<{ date: string; text: string }>) => void;
}) {
  const uid = useId();
  const [date, setDate] = useState("");
  const [text, setText] = useState("");
  const full = log.length >= LIMITS.logEntries;
  return (
    <section
      aria-labelledby={`${uid}-h`}
      className="flex flex-col gap-2"
      data-testid="research-log"
    >
      <h3 id={`${uid}-h`} className="text-sm font-medium">
        Research log
      </h3>
      <p className="text-xs text-muted-foreground">
        What you found, where, and what you changed. Saved with the person.
      </p>
      {log.length ? (
        <ol className="grid gap-1.5 text-sm" aria-label="Research log entries">
          {log.map((l, i) => (
            <li
              key={i}
              className="flex items-start justify-between gap-2 rounded-md border border-border p-2"
            >
              <span>
                {l.date ? <span className="mr-2 font-medium tabular-nums">{l.date}</span> : null}
                <span className="whitespace-pre-wrap">{l.text}</span>
              </span>
              <button
                type="button"
                className="shrink-0 text-xs text-link underline underline-offset-2"
                aria-label={`Remove log entry ${i + 1}`}
                onClick={() => onChange(log.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </li>
          ))}
        </ol>
      ) : null}
      <div className="grid grid-cols-[8rem_1fr] gap-2">
        <Field id={`${uid}-d`} label="Entry date">
          {(a) => (
            <Input
              {...a}
              value={date}
              maxLength={20}
              placeholder="2026-01-12"
              onChange={(e) => setDate(e.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
        <Field id={`${uid}-t`} label="Entry">
          {(a) => (
            <Input
              {...a}
              value={text}
              maxLength={LIMITS.logText}
              onChange={(e) => setText(e.target.value)}
              autoComplete="off"
            />
          )}
        </Field>
      </div>
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!text.trim() || full}
          onClick={() => {
            onChange([...log, { date: date.trim(), text: text.trim() }]);
            setDate("");
            setText("");
          }}
        >
          Add to log
        </Button>
        {full ? <span className="ml-2 text-xs text-muted-foreground">The log is full.</span> : null}
      </div>
    </section>
  );
}
