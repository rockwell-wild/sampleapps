"use client";

import "prosemirror-view/style/prosemirror.css";
import "prosemirror-tables/style/tables.css";

import {
  applySuggestion,
  applySuggestions,
  disableSuggestChanges,
  enableSuggestChanges,
  isSuggestChangesEnabled,
  revertSuggestion,
  revertSuggestions,
  suggestChanges,
  suggestChangesKey,
  withSuggestChanges,
} from "@handlewithcare/prosemirror-suggest-changes";
import { baseKeymap, toggleMark } from "prosemirror-commands";
import { history, redo, undo } from "prosemirror-history";
import { keymap } from "prosemirror-keymap";
import { splitListItem } from "prosemirror-schema-list";
import { EditorState, Plugin, PluginKey, TextSelection, type Transaction } from "prosemirror-state";
import { goToNextCell, tableEditing } from "prosemirror-tables";
import { Decoration, DecorationSet, EditorView } from "prosemirror-view";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Bold, Italic, MessageSquarePlus, Redo2, Save, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/field";
import { ApiClientError, apiFetch } from "@/lib/api/client";
import { isEditable } from "@/lib/contracts/state";
import type { CommentThread, Contract, Reply } from "@/lib/contracts/types";
import {
  changeIdGenerator,
  listChanges,
  listCommentAnchors,
  parseDoc,
  pruneMeta,
  type ChangeMetaMap,
} from "@/lib/editor/changes";
import { schema } from "@/lib/editor/schema";
import { cn } from "@/lib/utils";
import { ChangeBubble, CommentBubble, CommentComposer, formatWhen } from "./bubbles";

interface Props {
  contract: Contract;
  onSaved: (c: Contract) => void;
  onDirtyChange?: (dirty: boolean) => void;
  /** Printed above the document on the same sheet (letterhead). Not part of the editable doc. */
  header?: React.ReactNode;
  /** Printed below the document on the same sheet (signature block). Not editable. */
  footer?: React.ReactNode;
}

const WIDE = "(min-width: 1024px)";
function useWide(): boolean {
  return useSyncExternalStore(
    (cb) => {
      const mq = window.matchMedia(WIDE);
      mq.addEventListener("change", cb);
      return () => mq.removeEventListener("change", cb);
    },
    () => window.matchMedia(WIDE).matches,
    () => false,
  );
}

const clientId = (prefix: string) =>
  `${prefix}${crypto.randomUUID().replace(/-/g, "").slice(0, 12)}`;
const snapshot = (doc: unknown, comments: unknown, threads: unknown) =>
  JSON.stringify([doc, comments, threads]);
const refreshKey = new PluginKey("contract-refresh");

export default function ContractEditor({
  contract,
  onSaved,
  onDirtyChange,
  header,
  footer,
}: Props) {
  const hostRef = useRef<HTMLDivElement>(null);
  const paperRef = useRef<HTMLDivElement>(null);
  const asideRef = useRef<HTMLElement>(null);
  const viewRef = useRef<EditorView | null>(null);
  const metaRef = useRef<ChangeMetaMap>({ ...contract.changeMeta });
  const contractRef = useRef(contract);
  const editableRef = useRef(isEditable(contract.status));
  const commentsRef = useRef<Record<string, CommentThread>>(contract.comments);
  const saveRef = useRef<() => void>(() => {});
  const bubbleEls = useRef<Record<string, HTMLElement | null>>({});
  const savedRef = useRef(
    snapshot(parseDoc(contract.doc).toJSON(), contract.comments, contract.threads),
  );

  const [editorState, setEditorState] = useState<EditorState | null>(null);
  const [comments, setComments] = useState(contract.comments);
  const [threads, setThreads] = useState(contract.threads);
  const [draft, setDraft] = useState<{ from: number; to: number; quote: string } | null>(null);
  const [tops, setTops] = useState<{ tops: Record<string, number>; height: number }>({
    tops: {},
    height: 0,
  });
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [layoutTick, setLayoutTick] = useState(0);
  const wide = useWide();
  const editable = isEditable(contract.status);

  useEffect(() => {
    contractRef.current = contract;
    commentsRef.current = comments;
  });

  /* --------------------------------- mount ---------------------------------- */
  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const who = { author: "You", authorKind: "user" as const };
    const generateId = () => changeIdGenerator(metaRef.current, who)();

    const attribution = new Plugin({
      key: new PluginKey("attribution"),
      props: {
        decorations(state) {
          const decos: Decoration[] = [];
          const head = state.selection.from;
          for (const c of listChanges(state.doc)) {
            if (c.to <= c.from) continue;
            const m = metaRef.current[c.id];
            decos.push(
              Decoration.inline(c.from, c.to, {
                title: m ? `${m.author}, ${formatWhen(m.createdAt)}` : "Tracked change",
                "data-author": m?.author ?? "",
                class: head >= c.from && head <= c.to ? "pm-active" : "",
              }),
            );
          }
          for (const a of listCommentAnchors(state.doc)) {
            const t = commentsRef.current[a.id];
            decos.push(
              Decoration.inline(a.from, a.to, {
                class: cn(
                  t?.resolved && "pm-comment-resolved",
                  head >= a.from && head <= a.to && "pm-active",
                ),
              }),
            );
          }
          return DecorationSet.create(state.doc, decos);
        },
      },
    });

    const list = schema.nodes.list_item!;
    let state = EditorState.create({
      doc: parseDoc(contractRef.current.doc),
      plugins: [
        history(),
        keymap({
          "Mod-z": undo,
          "Mod-y": redo,
          "Shift-Mod-z": redo,
          "Mod-b": toggleMark(schema.marks.strong!),
          "Mod-i": toggleMark(schema.marks.em!),
          Enter: splitListItem(list),
          Tab: goToNextCell(1),
          "Shift-Tab": goToNextCell(-1),
        }),
        keymap(baseKeymap),
        tableEditing(),
        suggestChanges(),
        attribution,
        new Plugin({ key: refreshKey }),
      ],
    });
    // Suggest (track) changes by default so every edit renders as a redline.
    enableSuggestChanges(state, (tr: Transaction) => {
      state = state.apply(tr);
    });

    const view = new EditorView(host, {
      state,
      editable: () => editableRef.current,
      attributes: {
        role: "textbox",
        "aria-multiline": "true",
        "aria-label": "Contract document",
        class: "contract-doc-content",
      },
      dispatchTransaction: withSuggestChanges(function (this: EditorView, tr: Transaction) {
        const next = this.state.apply(tr);
        this.updateState(next);
        setEditorState(next);
      }, generateId as never),
    });
    viewRef.current = view;
    setEditorState(view.state);
    return () => {
      view.destroy();
      viewRef.current = null;
    };
  }, []);

  useEffect(() => {
    editableRef.current = editable;
    const v = viewRef.current;
    if (v) {
      v.updateState(v.state);
      bump();
    }
  }, [editable]);

  /** Re-run decorations after non-document changes (comment resolved, etc). */
  const refresh = useCallback(() => {
    const v = viewRef.current;
    if (v)
      v.dispatch(
        v.state.tr.setMeta(suggestChangesKey, { skip: true }).setMeta("addToHistory", false),
      );
  }, []);
  useEffect(() => {
    refresh();
  }, [comments, refresh]);

  /* ------------------------------ derived state ------------------------------ */
  const doc = editorState?.doc;
  const changes = useMemo(() => (doc ? listChanges(doc) : []), [doc]);
  const anchors = useMemo(() => (doc ? listCommentAnchors(doc) : []), [doc]);
  const head = editorState?.selection.from ?? 0;
  const tracking = editorState ? isSuggestChangesEnabled(editorState) : false;
  const selectionEmpty = editorState?.selection.empty ?? true;

  const dirty = useMemo(
    () => (doc ? snapshot(doc.toJSON(), comments, threads) !== savedRef.current : false),
    [doc, comments, threads],
  );
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [dirty, onDirtyChange]);

  const items = useMemo(() => {
    const out: Array<{ key: string; pos: number; kind: "change" | "comment" | "draft" }> = [];
    for (const c of changes) out.push({ key: c.id, pos: c.from, kind: "change" });
    for (const a of anchors)
      if (comments[a.id] && !comments[a.id]!.resolved)
        out.push({ key: a.id, pos: a.from, kind: "comment" });
    if (draft) out.push({ key: "__draft", pos: draft.from, kind: "draft" });
    return out.sort((a, b) => a.pos - b.pos);
  }, [changes, anchors, comments, draft]);

  /* ----------------------- align bubbles to their text ----------------------- */
  useLayoutEffect(() => {
    const view = viewRef.current;
    const host = hostRef.current;
    if (!view || !host || !wide) return;
    // Measured from the top of the sheet, which lines up with the top of the comments column.
    const hostTop = (paperRef.current ?? host).getBoundingClientRect().top;
    let cursor = 0;
    const next: Record<string, number> = {};
    for (const it of items) {
      let want = cursor;
      try {
        want = view.coordsAtPos(Math.min(it.pos, view.state.doc.content.size)).top - hostTop;
      } catch {
        /* position not renderable (e.g. inside a collapsed widget): stack after previous */
      }
      const top = Math.max(want, cursor);
      next[it.key] = Math.round(top);
      const h = bubbleEls.current[it.key]?.offsetHeight ?? 96;
      cursor = top + h + 8;
    }
    setTops((prev) =>
      JSON.stringify(prev.tops) === JSON.stringify(next) && prev.height === Math.round(cursor)
        ? prev
        : { tops: next, height: Math.round(cursor) },
    );
  }, [items, wide, threads, comments, editorState, layoutTick]);

  // Re-run the alignment whenever a bubble changes height (reply box opened, text wrapped, ...).
  useEffect(() => {
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setLayoutTick((t) => t + 1));
    for (const el of Object.values(bubbleEls.current)) if (el) ro.observe(el);
    return () => ro.disconnect();
  }, [items]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => bump());
    ro.observe(host);
    return () => ro.disconnect();
  }, []);

  /* --------------------------------- actions --------------------------------- */
  const run = (cmd: (s: EditorState, d?: (tr: Transaction) => void) => boolean) => {
    const v = viewRef.current;
    if (!v) return;
    cmd(v.state, v.dispatch.bind(v));
    v.focus();
  };

  const select = (from: number) => {
    const v = viewRef.current;
    if (!v) return;
    const pos = Math.min(from + 1, v.state.doc.content.size);
    v.dispatch(
      v.state.tr
        .setSelection(TextSelection.near(v.state.doc.resolve(pos)))
        .scrollIntoView()
        .setMeta(suggestChangesKey, { skip: true }),
    );
    v.focus();
  };

  const acceptChange = (id: string) => {
    run(applySuggestion(id as unknown as number));
    setThreads((t) => {
      const { [id]: _drop, ...rest } = t;
      void _drop;
      return rest;
    });
    delete metaRef.current[id];
  };
  const rejectChange = (id: string) => {
    run(revertSuggestion(id as unknown as number));
    setThreads((t) => {
      const { [id]: _drop, ...rest } = t;
      void _drop;
      return rest;
    });
    delete metaRef.current[id];
  };
  const replyToChange = (id: string, body: string) => {
    const r: Reply = {
      id: clientId("r"),
      author: "You",
      authorKind: "user",
      createdAt: new Date().toISOString(),
      body,
    };
    setThreads((t) => ({ ...t, [id]: [...(t[id] ?? []), r] }));
  };

  const startComment = () => {
    const v = viewRef.current;
    if (!v || v.state.selection.empty) return;
    const { from, to } = v.state.selection;
    setDraft({ from, to, quote: v.state.doc.textBetween(from, to, " ") });
  };
  const saveComment = (body: string) => {
    const v = viewRef.current;
    if (!v || !draft) return;
    const id = clientId("k");
    const tr = v.state.tr
      .addMark(draft.from, draft.to, schema.marks.comment!.create({ id }))
      .setMeta(suggestChangesKey, { skip: true });
    v.dispatch(tr);
    setComments((c) => ({
      ...c,
      [id]: {
        id,
        author: "You",
        authorKind: "user",
        createdAt: new Date().toISOString(),
        body,
        resolved: false,
        replies: [],
      },
    }));
    setDraft(null);
    v.focus();
  };
  const dismissComment = (id: string) => {
    const v = viewRef.current;
    const a = anchors.find((x) => x.id === id);
    if (v && a)
      v.dispatch(
        v.state.tr
          .removeMark(a.from, a.to, schema.marks.comment!.create({ id }))
          .setMeta(suggestChangesKey, { skip: true }),
      );
    setComments((c) => {
      const { [id]: _drop, ...rest } = c;
      void _drop;
      return rest;
    });
  };
  const resolveComment = (id: string) =>
    setComments((c) => ({ ...c, [id]: { ...c[id]!, resolved: true } }));
  const replyToComment = (id: string, body: string) =>
    setComments((c) => ({
      ...c,
      [id]: {
        ...c[id]!,
        replies: [
          ...c[id]!.replies,
          {
            id: clientId("r"),
            author: "You",
            authorKind: "user",
            createdAt: new Date().toISOString(),
            body,
          },
        ],
      },
    }));

  async function save() {
    const v = viewRef.current;
    if (!v || saving || !editableRef.current) return;
    setSaving(true);
    setMessage(null);
    const pending = v.state.doc;
    const body = {
      doc: pending.toJSON(),
      changeMeta: pruneMeta(pending, metaRef.current),
      comments,
      threads,
      note: note.trim() || undefined,
      rev: contractRef.current.rev,
    };
    try {
      const updated = await apiFetch<Contract>(
        `/api/v1/contracts/${contractRef.current.id}/document`,
        { method: "PUT", body },
      );
      metaRef.current = { ...updated.changeMeta };
      savedRef.current = snapshot(body.doc, updated.comments, updated.threads);
      setComments(updated.comments);
      setThreads(updated.threads);
      setNote("");
      setMessage({
        kind: "ok",
        text:
          updated.version === contractRef.current.version
            ? "No changes to save."
            : `Saved as version ${updated.version}.`,
      });
      onSaved(updated);
    } catch (e) {
      const text =
        e instanceof ApiClientError && e.status === 409
          ? e.body?.error.code === "limit_reached"
            ? "Version limit reached for this demo."
            : e.body?.error.code === "locked"
              ? "This contract is locked."
              : "The contract changed elsewhere. Reload and try again."
          : e instanceof Error
            ? e.message
            : "Save failed";
      setMessage({ kind: "error", text });
    } finally {
      setSaving(false);
    }
  }
  useEffect(() => {
    saveRef.current = () => void save();
  });

  // Ctrl/Cmd+S saves a version from anywhere on the page (instead of the browser's "save page").
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        saveRef.current();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  /* ---------------------------------- render ---------------------------------- */
  const openChanges = changes.length;
  const resolved = anchors.filter((a) => comments[a.id]?.resolved);
  const ctlDisabled = !editable;

  return (
    <div>
      {editable ? (
        <>
          <div
            role="toolbar"
            aria-label="Document tools"
            className="glass sticky top-14 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-border p-2"
          >
            <Button
              variant="ghost"
              size="sm"
              disabled={ctlDisabled}
              onClick={() => run(undo)}
              aria-label="Undo"
            >
              <Undo2 aria-hidden className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={ctlDisabled}
              onClick={() => run(redo)}
              aria-label="Redo"
            >
              <Redo2 aria-hidden className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={ctlDisabled}
              onClick={() => run(toggleMark(schema.marks.strong!))}
              aria-label="Bold"
            >
              <Bold aria-hidden className="size-4" />
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={ctlDisabled}
              onClick={() => run(toggleMark(schema.marks.em!))}
              aria-label="Italic"
            >
              <Italic aria-hidden className="size-4" />
            </Button>
            <span className="mx-1 h-6 w-px bg-border" aria-hidden />
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                className="size-4 accent-[var(--primary)]"
                checked={tracking}
                disabled={ctlDisabled}
                onChange={(e) =>
                  run(e.target.checked ? enableSuggestChanges : disableSuggestChanges)
                }
              />
              Track changes
            </label>
            <Button
              variant="outline"
              size="sm"
              disabled={ctlDisabled || selectionEmpty}
              onClick={startComment}
            >
              <MessageSquarePlus aria-hidden className="size-4" />
              Add comment
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={ctlDisabled || openChanges === 0}
              onClick={() => run(applySuggestions)}
            >
              Accept all
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={ctlDisabled || openChanges === 0}
              onClick={() => run(revertSuggestions)}
            >
              Reject all
            </Button>
            <span className="ml-auto flex flex-wrap items-center gap-2">
              <label htmlFor="version-note" className="sr-only">
                Version note
              </label>
              <Input
                id="version-note"
                className="h-9 w-48"
                placeholder="Version note (optional)"
                value={note}
                maxLength={200}
                onChange={(e) => setNote(e.target.value)}
                disabled={ctlDisabled}
              />
              <Button
                size="sm"
                onClick={() => void save()}
                disabled={ctlDisabled || saving || !dirty}
              >
                <Save aria-hidden className="size-4" />
                {saving ? "Saving…" : "Save version"}
              </Button>
            </span>
          </div>
          <div aria-live="polite" className="mb-2 min-h-5 text-sm">
            {message ? (
              <span
                role={message.kind === "error" ? "alert" : "status"}
                className={message.kind === "error" ? "text-danger" : "text-success"}
              >
                {message.text}
              </span>
            ) : dirty ? (
              <span className="text-muted-foreground">Unsaved changes</span>
            ) : (
              <span className="text-muted-foreground">
                All changes saved (version {contract.version})
              </span>
            )}
          </div>
        </>
      ) : null}

      <div className="grid gap-6 grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div>
          <div
            ref={paperRef}
            className={cn(
              "contract-doc doc-paper rounded-2xl border border-border bg-card",
              !editable && "contract-doc-readonly",
            )}
          >
            {header ? <div className="px-[clamp(1.25rem,4vw,3.25rem)] pt-8">{header}</div> : null}
            <div
              ref={hostRef}
              data-testid="contract-editor"
              data-tracking={tracking}
              data-editable={editable}
            />
            {footer ? (
              <div className="px-[clamp(1.25rem,4vw,3.25rem)] pb-[clamp(1.25rem,4vw,3.25rem)]">
                {footer}
              </div>
            ) : null}
          </div>
        </div>

        <aside
          ref={asideRef}
          aria-label="Comments and tracked changes"
          className="relative grid content-start gap-3 lg:block lg:min-h-[var(--sb-min)]"
          style={{ "--sb-min": `${tops.height}px` } as React.CSSProperties}
        >
          <h2 className="text-sm font-semibold lg:sr-only">
            Changes and comments{" "}
            <span className="font-normal text-muted-foreground">({openChanges} pending)</span>
          </h2>
          {items.length === 0 ? (
            <p className="text-sm text-muted-foreground lg:absolute lg:top-0">
              No tracked changes or comments yet. Type in the document to propose an edit.
            </p>
          ) : null}
          {items.map((it) => {
            const top = wide ? (tops.tops[it.key] ?? 0) : null;
            const setEl = (el: HTMLDivElement | null) => {
              bubbleEls.current[it.key] = el;
            };
            if (it.kind === "draft" && draft) {
              return (
                <CommentComposer
                  key={it.key}
                  ref={(el) => {
                    bubbleEls.current[it.key] = el;
                  }}
                  top={top}
                  quote={draft.quote}
                  onSave={saveComment}
                  onCancel={() => setDraft(null)}
                />
              );
            }
            if (it.kind === "change") {
              const c = changes.find((x) => x.id === it.key)!;
              return (
                <ChangeBubble
                  key={it.key}
                  ref={setEl}
                  change={c}
                  meta={metaRef.current[c.id]}
                  top={top}
                  active={head >= c.from && head <= c.to}
                  disabled={ctlDisabled}
                  replies={threads[c.id] ?? []}
                  onSelect={() => select(c.from)}
                  onReply={(b) => replyToChange(c.id, b)}
                  onAccept={() => acceptChange(c.id)}
                  onReject={() => rejectChange(c.id)}
                />
              );
            }
            const a = anchors.find((x) => x.id === it.key)!;
            const t = comments[a.id]!;
            return (
              <CommentBubble
                key={it.key}
                ref={setEl}
                thread={t}
                quote={a.quote}
                top={top}
                active={head >= a.from && head <= a.to}
                disabled={ctlDisabled}
                replies={t.replies}
                onSelect={() => select(a.from)}
                onReply={(b) => replyToComment(a.id, b)}
                onResolve={() => resolveComment(a.id)}
                onDismiss={() => dismissComment(a.id)}
              />
            );
          })}
          {resolved.length ? (
            <details
              className="mt-4 text-sm lg:absolute lg:left-0 lg:right-0"
              style={wide ? { top: tops.height } : undefined}
            >
              <summary className="cursor-pointer">Resolved comments ({resolved.length})</summary>
              <ul className="mt-2 grid gap-2">
                {resolved.map((a) => (
                  <li
                    key={a.id}
                    className="rounded-md border border-border p-2 text-xs text-muted-foreground"
                  >
                    <span className="font-semibold">{comments[a.id]!.author}</span>:{" "}
                    {comments[a.id]!.body}
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
