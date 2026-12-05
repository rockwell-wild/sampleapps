"use client";

import { useEffect, useRef, useState } from "react";
import { Select } from "@/components/ui/field";
import { apiFetch } from "@/lib/api/client";
import type { Contract, ContractVersion } from "@/lib/contracts/types";
import { diffLinesOfText, diffStats, summarizeDiff, type DiffRow } from "@/lib/editor/diff";
import { formatWhen } from "./bubbles";

export function VersionHistory({ contract }: { contract: Contract }) {
  const versions = contract.versions;
  const latest = versions.at(-1)!.n;
  // Defaults follow the newest save (previous vs latest) until the user picks versions.
  const [pickedFrom, setFrom] = useState<number | null>(null);
  const [pickedTo, setTo] = useState<number | null>(null);
  const to = pickedTo ?? latest;
  const from = pickedFrom ?? Math.max(1, latest - 1);
  const [rows, setRows] = useState<DiffRow[] | null>(null);
  const [stats, setStats] = useState<{ added: number; removed: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const cache = useRef<Record<string, string>>({});

  useEffect(() => {
    let cancelled = false;
    async function text(n: number): Promise<string> {
      const key = `${contract.id}:${n}`;
      if (cache.current[key] === undefined) {
        const v = await apiFetch<ContractVersion>(`/api/v1/contracts/${contract.id}/versions/${n}`);
        // ProseMirror loads when a version is compared, not with the contract page.
        const { docText, parseDoc } = await import("@/lib/editor/changes");
        cache.current[key] = docText(parseDoc(v.doc), "final");
      }
      return cache.current[key]!;
    }
    (async () => {
      try {
        const [a, b] = await Promise.all([text(from), text(to)]);
        if (cancelled) return;
        const lines = diffLinesOfText(a, b);
        setRows(summarizeDiff(lines, 1));
        setStats(diffStats(lines));
        setError(null);
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : "Could not load versions");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [contract.id, from, to]);

  return (
    <section
      aria-labelledby="versions-h"
      className="rounded-xl border border-border bg-card p-4"
      data-testid="version-history"
    >
      <h2 id="versions-h" className="text-base font-semibold">
        Version history
      </h2>
      <div
        className="mt-3 relative overflow-x-auto"
        tabIndex={0}
        role="region"
        aria-label="Version history, scrollable"
      >
        <table className="w-full min-w-[28rem] border-collapse text-sm">
          <caption className="sr-only">Saved versions of this contract</caption>
          <thead>
            <tr className="border-b border-border text-left">
              <th scope="col" className="py-1.5 pr-3 font-semibold">
                Version
              </th>
              <th scope="col" className="py-1.5 pr-3 font-semibold">
                Saved
              </th>
              <th scope="col" className="py-1.5 pr-3 font-semibold">
                By
              </th>
              <th scope="col" className="py-1.5 pr-3 font-semibold">
                Note
              </th>
              <th scope="col" className="py-1.5 text-right font-semibold">
                Pending
              </th>
            </tr>
          </thead>
          <tbody>
            {[...versions].reverse().map((v) => (
              <tr key={v.n} className="border-b border-border">
                <th scope="row" className="py-1.5 pr-3 text-left font-medium">
                  v{v.n}
                </th>
                <td className="py-1.5 pr-3">{formatWhen(v.createdAt)}</td>
                <td className="py-1.5 pr-3">{v.author}</td>
                <td className="py-1.5 pr-3 text-muted-foreground">{v.note}</td>
                <td className="py-1.5 text-right tabular-nums">{v.pendingChanges}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {versions.length > 1 ? (
        <div className="mt-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid gap-1">
              <label htmlFor="diff-from" className="text-xs font-medium">
                Compare
              </label>
              <Select
                id="diff-from"
                className="h-9 w-28"
                value={from}
                onChange={(e) => setFrom(Number(e.target.value))}
              >
                {versions.map((v) => (
                  <option key={v.n} value={v.n}>
                    v{v.n}
                  </option>
                ))}
              </Select>
            </div>
            <div className="grid gap-1">
              <label htmlFor="diff-to" className="text-xs font-medium">
                With
              </label>
              <Select
                id="diff-to"
                className="h-9 w-28"
                value={to}
                onChange={(e) => setTo(Number(e.target.value))}
              >
                {versions.map((v) => (
                  <option key={v.n} value={v.n}>
                    v{v.n}
                  </option>
                ))}
              </Select>
            </div>
            {stats ? (
              <p className="pb-2 text-sm text-muted-foreground" data-testid="diff-stats">
                {stats.added} words added, {stats.removed} removed
              </p>
            ) : null}
          </div>
          {error ? (
            <p role="alert" className="mt-2 text-sm text-danger">
              {error}
            </p>
          ) : null}
          <div
            className="mt-3 rounded-lg border border-border bg-background p-3 text-sm"
            data-testid="diff-view"
            aria-label={`Differences between version ${from} and version ${to}`}
            role="region"
          >
            {rows && rows.every((r) => r.kind === "gap" || !r.line.changed) ? (
              <p className="text-muted-foreground">No differences between these versions.</p>
            ) : null}
            {rows?.map((r, i) =>
              r.kind === "gap" ? (
                <p key={i} className="my-1 text-xs text-muted-foreground">
                  … {r.hidden} unchanged line{r.hidden === 1 ? "" : "s"} …
                </p>
              ) : (
                <p key={i} className="my-0.5 whitespace-pre-wrap">
                  {r.line.parts.map((p, j) =>
                    p.type === "add" ? (
                      <ins key={j} className="text-success underline">
                        <span className="sr-only">[added: </span>
                        {p.text}
                        <span className="sr-only">]</span>
                      </ins>
                    ) : p.type === "remove" ? (
                      <del key={j} className="text-danger line-through">
                        <span className="sr-only">[removed: </span>
                        {p.text}
                        <span className="sr-only">]</span>
                      </del>
                    ) : (
                      <span key={j}>{p.text}</span>
                    ),
                  )}
                </p>
              ),
            )}
          </div>
        </div>
      ) : (
        <p className="mt-3 text-sm text-muted-foreground">
          Save a second version to compare changes.
        </p>
      )}
    </section>
  );
}
