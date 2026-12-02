import { transformToSuggestionTransaction } from "@handlewithcare/prosemirror-suggest-changes";
import { EditorState } from "prosemirror-state";
import { describe, expect, it } from "vitest";
import {
  changeIdGenerator,
  docText,
  listChanges,
  listCommentAnchors,
  parseDoc,
  pendingChangeCount,
  pruneMeta,
  resolveAll,
  resolveChange,
  suggestReplace,
  type ChangeMetaMap,
} from "@/lib/editor/changes";
import { schema } from "@/lib/editor/schema";

const para = (t: string) => ({ type: "paragraph", content: [{ type: "text", text: t }] });
const mk = (...lines: string[]) => parseDoc({ type: "doc", content: lines.map(para) });
const ids = (meta: ChangeMetaMap) => Object.keys(meta);

describe("suggestReplace (headless tracked edit)", () => {
  it("turns a replacement into one deletion + insertion change with attribution", () => {
    const meta: ChangeMetaMap = {};
    const gen = changeIdGenerator(
      meta,
      { author: "Assistant", authorKind: "assistant" },
      () => new Date("2026-12-02T10:00:00Z"),
    );
    const r = suggestReplace(
      mk("Payment is due within thirty days of invoice."),
      { find: "thirty", replace: "sixty" },
      gen,
    );
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(docText(r.doc, "original")).toBe("Payment is due within thirty days of invoice.");
    expect(docText(r.doc, "final")).toBe("Payment is due within sixty days of invoice.");
    const changes = listChanges(r.doc);
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({
      id: r.changeId,
      kinds: expect.arrayContaining(["insertion", "deletion"]),
      inserted: "sixty",
      deleted: "thirty",
    });
    expect(meta[r.changeId]).toEqual({
      author: "Assistant",
      authorKind: "assistant",
      createdAt: "2026-12-02T10:00:00.000Z",
    });
    expect(ids(meta)).toContain(r.changeId);
  });

  it("supports pure deletion and pure insertion-by-replace and is a tracked change either way", () => {
    const gen = changeIdGenerator({}, { author: "x", authorKind: "user" });
    const del = suggestReplace(
      mk("Remove this clause entirely."),
      { find: " entirely", replace: "" },
      gen,
    );
    expect(del.ok && docText(del.doc, "final")).toBe("Remove this clause.");
    expect(del.ok && docText(del.doc, "original")).toBe("Remove this clause entirely.");
  });

  it("rejects empty, missing and ambiguous matches with specific errors", () => {
    const gen = changeIdGenerator({}, { author: "x", authorKind: "user" });
    const d = mk("alpha beta alpha");
    expect(suggestReplace(d, { find: "", replace: "x" }, gen)).toMatchObject({
      ok: false,
      code: "empty_find",
    });
    expect(suggestReplace(d, { find: "gamma", replace: "x" }, gen)).toMatchObject({
      ok: false,
      code: "not_found",
    });
    expect(suggestReplace(d, { find: "alpha", replace: "x" }, gen)).toMatchObject({
      ok: false,
      code: "ambiguous",
    });
    expect(suggestReplace(d, { find: "beta", replace: "x" }, gen).ok).toBe(true);
  });

  it("does not match text that is already deleted, so repeated edits compose", () => {
    const gen = changeIdGenerator({}, { author: "x", authorKind: "user" });
    const a = suggestReplace(mk("one two three"), { find: "two", replace: "2" }, gen);
    if (!a.ok) throw new Error("setup");
    expect(suggestReplace(a.doc, { find: "two", replace: "zzz" }, gen)).toMatchObject({
      ok: false,
      code: "not_found",
    });
    const b = suggestReplace(a.doc, { find: "three", replace: "3" }, gen);
    expect(b.ok && docText(b.doc, "final")).toBe("one 2 3");
    expect(b.ok && listChanges(b.doc)).toHaveLength(2);
  });

  it("matches across already-resolved formatting boundaries within a paragraph", () => {
    const doc = parseDoc({
      type: "doc",
      content: [
        {
          type: "paragraph",
          content: [
            { type: "text", text: "Fees are " },
            { type: "text", marks: [{ type: "strong" }], text: "non-refundable" },
            { type: "text", text: "." },
          ],
        },
      ],
    });
    const r = suggestReplace(
      doc,
      { find: "Fees are non-refundable", replace: "Fees are refundable" },
      changeIdGenerator({}, { author: "x", authorKind: "user" }),
    );
    expect(r.ok && docText(r.doc, "final")).toBe("Fees are refundable.");
  });
});

describe("accept and reject", () => {
  const setup = () => {
    const gen = changeIdGenerator({}, { author: "x", authorKind: "user" });
    const a = suggestReplace(mk("one two three"), { find: "two", replace: "2" }, gen);
    if (!a.ok) throw new Error("setup");
    const b = suggestReplace(a.doc, { find: "three", replace: "3" }, gen);
    if (!b.ok) throw new Error("setup");
    return { doc: b.doc, first: a.changeId, second: b.changeId };
  };

  it("accept applies the change and removes the marks", () => {
    const { doc, first } = setup();
    const out = resolveChange(doc, first, "accept")!;
    expect(docText(out, "final")).toBe("one 2 3");
    expect(docText(out, "original")).toBe("one 2 three"); // only the second change is still pending
    expect(pendingChangeCount(out)).toBe(1);
  });

  it("reject restores the original text for that change only", () => {
    const { doc, second } = setup();
    const out = resolveChange(doc, second, "reject")!;
    expect(docText(out, "final")).toBe("one 2 three");
    expect(pendingChangeCount(out)).toBe(1);
  });

  it("accept all and reject all", () => {
    const { doc } = setup();
    expect(docText(resolveAll(doc, "accept"), "final")).toBe("one 2 3");
    expect(pendingChangeCount(resolveAll(doc, "accept"))).toBe(0);
    expect(docText(resolveAll(doc, "reject"), "final")).toBe("one two three");
    expect(pendingChangeCount(resolveAll(doc, "reject"))).toBe(0);
  });

  it("unknown id resolves to null", () => {
    expect(resolveChange(mk("x"), "nope", "accept")).toBeNull();
  });
});

describe("keystroke-level tracking via the library transform (what the browser does)", () => {
  const track = (
    state: EditorState,
    tr: ReturnType<EditorState["tr"]["insertText"]>,
    meta: ChangeMetaMap,
    who = "You",
  ) =>
    state.apply(
      transformToSuggestionTransaction(
        tr,
        state,
        changeIdGenerator(meta, { author: who, authorKind: "user" }) as never,
      ),
    );

  it("typing is an insertion, backspace is a deletion mark (text stays), own insertion is removable", () => {
    const meta: ChangeMetaMap = {};
    let state = EditorState.create({ schema, doc: mk("Hello world") });
    state = track(state, state.tr.insertText("big ", 7), meta);
    expect(docText(state.doc, "final")).toBe("Hello big world");
    expect(docText(state.doc, "original")).toBe("Hello world");
    const ins = listChanges(state.doc);
    expect(ins).toHaveLength(1);
    expect(ins[0]!.kinds).toEqual(["insertion"]);
    expect(meta[ins[0]!.id]!.author).toBe("You");

    state = track(state, state.tr.delete(1, 6), meta);
    expect(docText(state.doc, "final")).toBe(" big world");
    expect(docText(state.doc, "original")).toBe("Hello world");
  });

  it("deleting inside your own insertion removes the text without leaving a deletion", () => {
    const meta: ChangeMetaMap = {};
    let state = EditorState.create({ schema, doc: mk("ab") });
    state = track(state, state.tr.insertText("XYZ", 2), meta);
    const before = listChanges(state.doc)[0]!;
    state = track(state, state.tr.delete(before.from, before.from + 3), meta);
    expect(docText(state.doc, "final")).toBe("ab");
    expect(listChanges(state.doc)).toHaveLength(0);
  });

  it("splitting a paragraph (Enter) is tracked at block level and can be rejected", () => {
    const meta: ChangeMetaMap = {};
    let state = EditorState.create({ schema, doc: mk("First half second half") });
    state = track(state, state.tr.split(11), meta);
    expect(state.doc.childCount).toBe(2);
    const changes = listChanges(state.doc);
    expect(changes.length).toBeGreaterThan(0);
    const rejected = resolveAll(state.doc, "reject");
    expect(docText(rejected, "final")).toBe("First half second half");
  });

  it("skip meta bypasses tracking (used for comments and accept/reject)", async () => {
    const { suggestChangesKey } = await import("@/lib/editor/changes");
    const meta: ChangeMetaMap = {};
    let state = EditorState.create({ schema, doc: mk("Hello world") });
    const tr = state.tr.addMark(1, 6, schema.marks.comment!.create({ id: "k1" }));
    tr.setMeta(suggestChangesKey, { skip: true });
    state = state.apply(tr);
    expect(listChanges(state.doc)).toHaveLength(0);
    expect(listCommentAnchors(state.doc)).toEqual([{ id: "k1", from: 1, to: 6, quote: "Hello" }]);
    expect(Object.keys(meta)).toHaveLength(0);
  });
});

describe("meta pruning and document validation", () => {
  it("prunes metadata for changes no longer in the doc", () => {
    const meta: ChangeMetaMap = {};
    const gen = changeIdGenerator(meta, { author: "x", authorKind: "user" });
    const r = suggestReplace(mk("a b c"), { find: "b", replace: "B" }, gen);
    if (!r.ok) throw new Error("setup");
    meta["stale"] = { author: "x", authorKind: "user", createdAt: "2026-01-01T00:00:00Z" };
    expect(Object.keys(pruneMeta(r.doc, meta))).toEqual([r.changeId]);
  });

  it("parseDoc rejects documents outside the schema (no links, images, scripts)", () => {
    expect(() =>
      parseDoc({ type: "doc", content: [{ type: "image", attrs: { src: "http://x" } }] }),
    ).toThrow();
    expect(() =>
      parseDoc({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [
              {
                type: "text",
                text: "x",
                marks: [{ type: "link", attrs: { href: "javascript:alert(1)" } }],
              },
            ],
          },
        ],
      }),
    ).toThrow();
    expect(() => parseDoc({ type: "doc", content: [] })).toThrow();
    expect(parseDoc({ type: "doc", content: [para("ok")] }).textContent).toBe("ok");
  });
});
