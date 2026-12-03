"use client";

import { useMemo, useRef, useState } from "react";
import { BookOpenCheck, Download, FileUp, Printer, RotateCcw, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  download,
  exportGedcom,
  exportJson,
  readImportFile,
  svgToPng,
  type ImportReport,
} from "@/lib/family/files";
import { layoutTree } from "@/lib/family/layout";
import { layoutBounds, renderStaticSvg } from "@/lib/family/render";
import { auditSources } from "@/lib/family/audit";
import { livingCount, redactLiving } from "@/lib/family/privacy";
import { useFamily } from "@/lib/family/store";

export function DataMenu({
  onPrint,
  onReviewChecks,
}: {
  onPrint: (svg: string) => void;
  onReviewChecks: () => void;
}) {
  const tree = useFamily((s) => s.tree);
  const focusId = useFamily((s) => s.focusId);
  const mode = useFamily((s) => s.mode);
  const collapsed = useFamily((s) => s.collapsed);
  const canUndo = useFamily((s) => s.history.length > 0);
  const { undo, replaceTree, loadSample, startEmpty, setNotice } = useFamily.getState();
  const fileRef = useRef<HTMLInputElement>(null);
  const [report, setReport] = useState<ImportReport | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<"sample" | "sourced" | "empty" | null>(null);
  const [pendingExport, setPendingExport] = useState<(() => void) | null>(null);
  const issues = useMemo(() => auditSources(tree).length, [tree]);
  const living = livingCount(tree);
  /** Exports always go ahead, but source problems are pointed out first. */
  const guarded = (fn: () => void) => (issues ? setPendingExport(() => fn) : fn());

  const staticView = useMemo(() => {
    if (!focusId) return null;
    const safe = redactLiving(tree);
    const layout = layoutTree(safe, { rootId: focusId, mode, collapsed: new Set(collapsed) });
    return {
      layout,
      svg: renderStaticSvg(safe, layout, {
        title: tree.sample ? "Sample family tree (fictional data)" : "Family tree",
        focusId,
      }),
      ...layoutBounds(layout),
    };
  }, [tree, focusId, mode, collapsed]);

  const hasPeople = Object.keys(tree.people).length > 0;

  async function onFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      setReport(await readImportFile(file));
    } catch (e) {
      setNotice({
        kind: "error",
        text: e instanceof Error ? e.message : "That file could not be imported.",
      });
    } finally {
      setBusy(false);
    }
  }

  async function png() {
    if (!staticView) return;
    try {
      download(
        "family-tree.png",
        await svgToPng(staticView.svg, staticView.width, staticView.height + 28),
        "image/png",
      );
    } catch (e) {
      setNotice({ kind: "error", text: e instanceof Error ? e.message : "PNG export failed." });
    }
  }

  return (
    <div
      className="flex flex-wrap items-center gap-2"
      role="group"
      aria-label="Import, export and data"
    >
      <input
        ref={fileRef}
        type="file"
        accept=".ged,.gedcom,.json,application/json,text/plain"
        className="sr-only"
        aria-label="Choose a GEDCOM or JSON file to import"
        data-testid="import-input"
        onChange={(e) => void onFile(e.target.files?.[0]).finally(() => (e.target.value = ""))}
      />
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => fileRef.current?.click()}
      >
        <FileUp className="size-4" aria-hidden="true" /> Import
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!hasPeople}
        onClick={() => guarded(() => download("family-tree.ged", exportGedcom(tree)))}
      >
        <Download className="size-4" aria-hidden="true" /> GEDCOM
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!hasPeople}
        onClick={() =>
          guarded(() => download("family-tree.json", exportJson(tree), "application/json"))
        }
      >
        <Download className="size-4" aria-hidden="true" /> JSON
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!staticView?.layout.nodes.length}
        onClick={() => guarded(() => void png())}
      >
        <Download className="size-4" aria-hidden="true" /> PNG
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={!staticView?.layout.nodes.length}
        onClick={() => guarded(() => staticView && onPrint(staticView.svg))}
      >
        <Printer className="size-4" aria-hidden="true" /> Print / PDF
      </Button>
      <Button type="button" variant="outline" size="sm" disabled={!canUndo} onClick={undo}>
        <Undo2 className="size-4" aria-hidden="true" /> Undo
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => (hasPeople && !tree.sample ? setConfirm("sample") : loadSample())}
      >
        <RotateCcw className="size-4" aria-hidden="true" /> Sample family
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        data-testid="sourced-sample"
        onClick={() => (hasPeople && !tree.sample ? setConfirm("sourced") : loadSample("sourced"))}
      >
        <BookOpenCheck className="size-4" aria-hidden="true" /> Sourced sample
      </Button>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => (hasPeople && !tree.sample ? setConfirm("empty") : startEmpty())}
        data-testid="start-empty"
      >
        Start empty
      </Button>

      <Dialog open={!!report} onClose={() => setReport(null)} title="Import file?">
        {report ? (
          <>
            <p className="text-sm">
              Found <strong>{report.stats.people}</strong> people and{" "}
              <strong>{report.stats.families}</strong> families in this{" "}
              {report.format === "gedcom" ? "GEDCOM" : "JSON"} file. It is read in your browser and
              not uploaded.
            </p>
            {report.warnings.length ? (
              <div>
                <h3 className="text-sm font-semibold">Not everything could be imported</h3>
                <ul className="mt-1 list-disc pl-5 text-sm" data-testid="import-warnings">
                  {report.warnings.map((w, i) => (
                    <li key={i}>{w}</li>
                  ))}
                </ul>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No warnings.</p>
            )}
            <p className="text-sm text-muted-foreground">
              Importing replaces the tree you are looking at. You can undo it afterwards.
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setReport(null)}>
                Cancel
              </Button>
              <Button
                type="button"
                data-testid="confirm-import"
                onClick={() => {
                  replaceTree(report.tree);
                  setReport(null);
                }}
              >
                Replace my tree
              </Button>
            </div>
          </>
        ) : null}
      </Dialog>

      {living ? (
        <p
          role="note"
          className="basis-full text-xs text-muted-foreground"
          data-testid="living-note"
        >
          {living} {living === 1 ? "person is" : "people are"} marked living. Exports, PNG and print
          include their names only.
        </p>
      ) : null}

      <Dialog
        open={pendingExport !== null}
        onClose={() => setPendingExport(null)}
        title="Source problems found"
      >
        <p className="text-sm" data-testid="export-warning">
          The Checks tab lists {issues} problem{issues === 1 ? "" : "s"} with confidence tiers or
          sources. You can export anyway, or fix them first.
        </p>
        <div className="flex justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setPendingExport(null);
              onReviewChecks();
            }}
          >
            Review in Checks
          </Button>
          <Button
            type="button"
            data-testid="export-anyway"
            onClick={() => {
              const fn = pendingExport;
              setPendingExport(null);
              fn?.();
            }}
          >
            Export anyway
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={
          confirm === "empty"
            ? "Start an empty tree?"
            : confirm === "sourced"
              ? "Replace your tree with the sourced sample?"
              : "Replace your tree with the sample?"
        }
      >
        <p className="text-sm text-muted-foreground">
          This replaces the tree you are working on. You can undo it right afterwards, or export a
          file first.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setConfirm(null)}>
            Cancel
          </Button>
          <Button
            type="button"
            data-testid="confirm-replace"
            onClick={() => {
              const what = confirm;
              setConfirm(null);
              if (what === "empty") startEmpty();
              else loadSample(what === "sourced" ? "sourced" : "large");
            }}
          >
            {confirm === "empty" ? "Start empty" : "Load sample"}
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
