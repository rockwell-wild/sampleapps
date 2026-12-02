import { addSuggestionMarks } from "@handlewithcare/prosemirror-suggest-changes";
import { Schema, type MarkSpec, type NodeSpec } from "prosemirror-model";
import { bulletList, listItem, orderedList } from "prosemirror-schema-list";
import { tableNodes } from "prosemirror-tables";

/**
 * One schema for the browser editor and the server (headless edits for the chatbot, validation).
 * Deliberately no link or image nodes: the document cannot carry URLs or remote content.
 */

// Containers whose children may carry block-level suggestion marks (inserted/deleted paragraphs, rows...).
const SUG = "insertion modification deletion";

const nodes: Record<string, NodeSpec> = {
  doc: { content: "block+", marks: SUG },
  paragraph: {
    group: "block",
    content: "inline*",
    parseDOM: [{ tag: "p" }],
    toDOM: () => ["p", 0],
  },
  heading: {
    group: "block",
    content: "inline*",
    defining: true,
    attrs: { level: { default: 2, validate: "number" } },
    parseDOM: [1, 2, 3].map((level) => ({ tag: `h${level}`, attrs: { level } })),
    toDOM: (n) => [`h${n.attrs.level as number}`, 0],
  },
  text: { group: "inline" },
  hard_break: {
    inline: true,
    group: "inline",
    selectable: false,
    parseDOM: [{ tag: "br" }],
    toDOM: () => ["br"],
  },
  bullet_list: { ...bulletList, content: "list_item+", group: "block", marks: SUG },
  ordered_list: { ...orderedList, content: "list_item+", group: "block", marks: SUG },
  list_item: { ...listItem, content: "paragraph block*", marks: SUG },
  ...tableNodes({ tableGroup: "block", cellContent: "block+", cellAttributes: {} }),
};
for (const name of ["table", "table_row", "table_cell", "table_header"]) {
  nodes[name] = { ...nodes[name]!, marks: SUG };
}

const marks: Record<string, MarkSpec> = {
  strong: { parseDOM: [{ tag: "strong" }, { tag: "b" }], toDOM: () => ["strong", 0] },
  em: { parseDOM: [{ tag: "em" }, { tag: "i" }], toDOM: () => ["em", 0] },
  /** Anchors a comment thread to a text range. The thread itself lives in the contract record. */
  comment: {
    attrs: { id: { default: "" } },
    inclusive: false,
    excludes: "",
    parseDOM: [
      {
        tag: "span[data-comment-id]",
        getAttrs: (el) => ({ id: (el as HTMLElement).dataset.commentId ?? "" }),
      },
    ],
    toDOM: (m) => ["span", { class: "pm-comment", "data-comment-id": m.attrs.id as string }, 0],
  },
};

export const schema = new Schema({ nodes, marks: addSuggestionMarks(marks) });

export type PMJson = Record<string, unknown>;
