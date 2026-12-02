import { diffWordsWithSpace } from "diff";

export interface DiffPart {
  type: "same" | "add" | "remove";
  text: string;
}
export interface DiffLine {
  parts: DiffPart[];
  changed: boolean;
}
export type DiffRow = { kind: "line"; line: DiffLine } | { kind: "gap"; hidden: number };

/** Word-level diff of two plain texts, grouped by line. */
export function diffLinesOfText(a: string, b: string): DiffLine[] {
  const lines: DiffLine[] = [{ parts: [], changed: false }];
  for (const p of diffWordsWithSpace(a, b)) {
    const type: DiffPart["type"] = p.added ? "add" : p.removed ? "remove" : "same";
    const segments = p.value.split("\n");
    segments.forEach((seg, i) => {
      if (i > 0) lines.push({ parts: [], changed: false });
      if (seg === "" && segments.length > 1) {
        // a removed/added newline still marks the line as changed
        if (type !== "same") lines[lines.length - 1]!.changed = true;
        return;
      }
      if (seg === "") return;
      const line = lines[lines.length - 1]!;
      line.parts.push({ type, text: seg });
      if (type !== "same") line.changed = true;
    });
  }
  return lines;
}

/** Keep changed lines plus `context` unchanged lines around them; collapse the rest into gaps. */
export function summarizeDiff(lines: DiffLine[], context = 1): DiffRow[] {
  const keep = new Array<boolean>(lines.length).fill(false);
  lines.forEach((l, i) => {
    if (!l.changed) return;
    for (let k = Math.max(0, i - context); k <= Math.min(lines.length - 1, i + context); k++)
      keep[k] = true;
  });
  const rows: DiffRow[] = [];
  let hidden = 0;
  lines.forEach((l, i) => {
    if (keep[i]) {
      if (hidden) rows.push({ kind: "gap", hidden });
      hidden = 0;
      rows.push({ kind: "line", line: l });
    } else hidden++;
  });
  if (hidden) rows.push({ kind: "gap", hidden });
  return rows;
}

export function diffStats(lines: DiffLine[]): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const l of lines)
    for (const p of l.parts) {
      const words = p.text.trim() ? p.text.trim().split(/\s+/).length : 0;
      if (p.type === "add") added += words;
      if (p.type === "remove") removed += words;
    }
  return { added, removed };
}
