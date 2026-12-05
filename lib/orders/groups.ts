import { getProduct } from "@/lib/catalog";
import type { OrderLine } from "./types";

/** Lines added together by the desk's "Complete the setup" arrive as one group of this name. */
export const BUNDLE_GROUP = "Workspace bundle";

export const groupOf = (l: OrderLine): string | null => l.group ?? null;

export interface OptionRow {
  attribute: string;
  values: string[];
}

/** What was chosen on a configurable line, by the labels the visitor saw. Empty for plain products. */
export function optionRows(l: OrderLine): OptionRow[] {
  const attrs = getProduct(l.productId)?.config?.attributes ?? [];
  const out: OptionRow[] = [];
  for (const a of attrs) {
    const picked = l.selection?.[a.id] ?? [];
    if (!picked.length) continue;
    out.push({
      attribute: a.label,
      values: picked.map((v) => a.options.find((o) => o.id === v)?.label ?? v),
    });
  }
  return out;
}

export interface Arrangement {
  order: string[];
  groups: Record<string, string | null>;
}

/**
 * Move one line so it sits just before (or after) another and joins that line's group, which is what
 * dropping a row onto another row means. Dropping at the very end (`target` null) leaves it ungrouped.
 */
export function moveLine(
  lines: OrderLine[],
  id: string,
  target: string | null,
  place: "before" | "after",
): Arrangement {
  const ids = lines.map((l) => l.id).filter((x) => x !== id);
  const at = target ? ids.indexOf(target) : -1;
  const index = target && at >= 0 ? (place === "before" ? at : at + 1) : ids.length;
  ids.splice(index, 0, id);
  const tgt = target ? lines.find((l) => l.id === target) : undefined;
  return { order: ids, groups: { [id]: tgt ? groupOf(tgt) : null } };
}

/** One step up or down among all lines, taking the group of the line it passes. */
export function shiftLine(lines: OrderLine[], id: string, dir: -1 | 1): Arrangement | null {
  const i = lines.findIndex((l) => l.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= lines.length) return null;
  const ids = lines.map((l) => l.id);
  [ids[i], ids[j]] = [ids[j]!, ids[i]!];
  const passed = lines[j]!;
  const mine = lines[i]!;
  // Stay in the group unless the move takes the line across a group boundary into another group.
  const same = groupOf(passed) === groupOf(mine);
  return { order: ids, groups: same ? {} : { [id]: groupOf(passed) } };
}

/**
 * Name the selected lines as one group, gathered together. They go after the last line already in a
 * group of that name (so reusing a name joins it), or else at the place of the first selected line.
 */
export function groupLines(lines: OrderLine[], picked: Set<string>, name: string): Arrangement {
  const chosen = lines.filter((l) => picked.has(l.id));
  const rest = lines.filter((l) => !picked.has(l.id));
  const lastMember = rest.map((l) => l.group).lastIndexOf(name);
  const firstAt = lines.findIndex((l) => picked.has(l.id));
  const before =
    lastMember >= 0
      ? lastMember + 1
      : lines.slice(0, firstAt).filter((l) => !picked.has(l.id)).length;
  const ids = rest.map((l) => l.id);
  ids.splice(before, 0, ...chosen.map((l) => l.id));
  return { order: ids, groups: Object.fromEntries(chosen.map((l) => [l.id, name])) };
}

export function ungroupLines(lines: OrderLine[], picked: Set<string>): Arrangement {
  return {
    order: lines.map((l) => l.id),
    groups: Object.fromEntries(lines.filter((l) => picked.has(l.id)).map((l) => [l.id, null])),
  };
}
