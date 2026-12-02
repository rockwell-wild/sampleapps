import {
  applySuggestion,
  revertSuggestion,
  suggestChangesKey,
  transformToSuggestionTransaction,
} from "@handlewithcare/prosemirror-suggest-changes";
import type { Node as PMNode } from "prosemirror-model";
import { EditorState } from "prosemirror-state";
import { schema, type PMJson } from "./schema";

/**
 * Headless (no DOM) change tracking helpers. Used by the server for chatbot edits and
 * validation, and by the browser for the sidebar. Thin adapter over
 * @handlewithcare/prosemirror-suggest-changes so the library can be swapped in one place.
 */

export type ChangeKind = "insertion" | "deletion" | "modification";

export interface ChangeMeta {
  author: string;
  authorKind: "user" | "assistant";
  /** ISO timestamp. */
  createdAt: string;
}
export type ChangeMetaMap = Record<string, ChangeMeta>;

export interface Change {
  id: string;
  kinds: ChangeKind[];
  from: number;
  to: number;
  inserted: string;
  deleted: string;
  /** True when a whole block (paragraph, row, list item) is inserted or deleted. */
  block: boolean;
}

const ZWSP = /​/g;
const clean = (s: string) => s.replace(ZWSP, "");

export function parseDoc(json: unknown): PMNode {
  const node = schema.nodeFromJSON(json);
  node.check();
  return node;
}

const MARKS = ["insertion", "deletion", "modification"] as const;

export function listChanges(doc: PMNode): Change[] {
  const byId = new Map<string, Change>();
  doc.descendants((node, pos) => {
    for (const mark of node.marks) {
      if (!(MARKS as readonly string[]).includes(mark.type.name)) continue;
      const id = String(mark.attrs.id);
      let c = byId.get(id);
      if (!c) {
        c = {
          id,
          kinds: [],
          from: pos,
          to: pos + node.nodeSize,
          inserted: "",
          deleted: "",
          block: false,
        };
        byId.set(id, c);
      }
      const kind = mark.type.name as ChangeKind;
      if (!c.kinds.includes(kind)) c.kinds.push(kind);
      c.from = Math.min(c.from, pos);
      c.to = Math.max(c.to, pos + node.nodeSize);
      if (node.isText) {
        if (kind === "insertion") c.inserted += clean(node.text ?? "");
        if (kind === "deletion") c.deleted += clean(node.text ?? "");
      } else if (!node.isInline) {
        c.block = true;
      }
    }
    return true;
  });
  return [...byId.values()].sort((a, b) => a.from - b.from);
}

export interface CommentAnchor {
  id: string;
  from: number;
  to: number;
  quote: string;
}

export function listCommentAnchors(doc: PMNode): CommentAnchor[] {
  const byId = new Map<string, CommentAnchor>();
  doc.descendants((node, pos) => {
    if (!node.isText) return true;
    for (const mark of node.marks) {
      if (mark.type.name !== "comment") continue;
      const id = String(mark.attrs.id);
      const a = byId.get(id) ?? { id, from: pos, to: pos + node.nodeSize, quote: "" };
      a.from = Math.min(a.from, pos);
      a.to = Math.max(a.to, pos + node.nodeSize);
      a.quote += clean(node.text ?? "");
      byId.set(id, a);
    }
    return true;
  });
  return [...byId.values()].sort((a, b) => a.from - b.from);
}

/**
 * Plain text, one line per textblock. mode "final": as if every suggestion were accepted.
 * mode "original": as if every suggestion were rejected.
 */
export function docText(doc: PMNode, mode: "final" | "original" = "final"): string {
  const lines: string[] = [];
  doc.descendants((node) => {
    if (!node.isTextblock) return true;
    let line = "";
    node.descendants((child) => {
      const ins = child.marks.some((m) => m.type.name === "insertion");
      const del = child.marks.some((m) => m.type.name === "deletion");
      if ((mode === "final" && del) || (mode === "original" && ins)) return false;
      if (child.isText) line += child.text ?? "";
      else if (child.type.name === "hard_break") line += "\n";
      return false;
    });
    lines.push(clean(line));
    return false;
  });
  return lines.join("\n");
}

export function pendingChangeCount(doc: PMNode): number {
  return listChanges(doc).length;
}

/* ------------------------------ identities -------------------------------- */

export function newChangeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return `c${Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("")}`;
}

/** Builds the id generator handed to the library; records who made each change and when. */
export function changeIdGenerator(
  meta: ChangeMetaMap,
  who: { author: string; authorKind: "user" | "assistant" },
  now: () => Date = () => new Date(),
) {
  return (): string => {
    const id = newChangeId();
    meta[id] = { author: who.author, authorKind: who.authorKind, createdAt: now().toISOString() };
    return id;
  };
}

/** Drop metadata for changes that no longer exist in the document. */
export function pruneMeta(doc: PMNode, meta: ChangeMetaMap): ChangeMetaMap {
  const live = new Set(listChanges(doc).map((c) => c.id));
  return Object.fromEntries(Object.entries(meta).filter(([id]) => live.has(id)));
}

/* ------------------------- accept / reject (headless) ---------------------- */

export function resolveChange(doc: PMNode, id: string, action: "accept" | "reject"): PMNode | null {
  const state = EditorState.create({ schema, doc });
  const cmd =
    action === "accept"
      ? applySuggestion(id as unknown as number)
      : revertSuggestion(id as unknown as number);
  let next: EditorState | null = null;
  const ran = cmd(state, (tr) => {
    next = state.apply(tr);
  });
  return ran && next ? (next as EditorState).doc : null;
}

export function resolveAll(doc: PMNode, action: "accept" | "reject"): PMNode {
  let current = doc;
  for (const c of listChanges(doc)) current = resolveChange(current, c.id, action) ?? current;
  return current;
}

/* ----------------------- tracked find/replace (headless) -------------------- */

export type SuggestResult =
  | { ok: true; doc: PMNode; changeId: string }
  | { ok: false; code: "empty_find" | "not_found" | "ambiguous"; message: string };

interface LiveChar {
  ch: string;
  pos: number;
}

/** Text that is not already deleted, with a document position per character. Textblocks are separated by "\n". */
function liveText(doc: PMNode): { chars: LiveChar[]; text: string } {
  const chars: LiveChar[] = [];
  let first = true;
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;
    if (!first) chars.push({ ch: "\n", pos: -1 });
    first = false;
    node.forEach((child, offset) => {
      if (!child.isText) return;
      if (child.marks.some((m) => m.type.name === "deletion")) return;
      const base = pos + 1 + offset;
      const t = child.text ?? "";
      for (let i = 0; i < t.length; i++) {
        if (t[i] !== "​") chars.push({ ch: t[i]!, pos: base + i });
      }
    });
    return false;
  });
  return { chars, text: chars.map((c) => c.ch).join("") };
}

/**
 * Propose replacing `find` with `replace` as a tracked change (deletion + insertion sharing one id).
 * `find` must match exactly once within a single textblock of the live (non-deleted) text.
 */
export function suggestReplace(
  doc: PMNode,
  args: { find: string; replace: string },
  generateId: () => string,
): SuggestResult {
  const { find, replace } = args;
  if (!find) return { ok: false, code: "empty_find", message: "Provide the exact text to replace" };
  const { chars, text } = liveText(doc);
  const first = text.indexOf(find);
  if (first === -1)
    return { ok: false, code: "not_found", message: "That text was not found in the document" };
  if (text.indexOf(find, first + 1) !== -1) {
    return {
      ok: false,
      code: "ambiguous",
      message: "That text appears more than once. Include more surrounding words.",
    };
  }
  const startChar = chars[first]!;
  const endChar = chars[first + find.length - 1]!;
  if (startChar.pos < 0 || endChar.pos < 0 || find.includes("\n")) {
    return { ok: false, code: "not_found", message: "Text must be within a single paragraph" };
  }
  const from = startChar.pos;
  const to = endChar.pos + 1;
  const state = EditorState.create({ schema, doc });
  const tr = replace
    ? state.tr.replaceWith(from, to, schema.text(replace))
    : state.tr.delete(from, to);
  const tracked = transformToSuggestionTransaction(tr, state, generateId as never);
  const next = state.apply(tracked);
  const changes = listChanges(next.doc);
  const mine = changes.find((c) =>
    replace ? c.inserted.includes(replace) : c.deleted.includes(find),
  );
  return { ok: true, doc: next.doc, changeId: mine?.id ?? changes[changes.length - 1]?.id ?? "" };
}

export { suggestChangesKey };
export type { PMJson };
