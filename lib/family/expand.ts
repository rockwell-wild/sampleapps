import { descendantsOf, type Graph } from "./graph";

/** Number of generations below `rootId` (0 when the person has no descendants). */
export function generationsBelow(g: Graph, rootId: string): number {
  let max = 0;
  for (const d of descendantsOf(g, rootId).values()) max = Math.max(max, d);
  return max;
}

/**
 * People to collapse so that exactly `generations` generations below `rootId` stay visible
 * (0 shows only the root's own generation). Collapsing a person hides their children.
 */
export function collapseBeyond(g: Graph, rootId: string, generations: number): string[] {
  const desc = descendantsOf(g, rootId);
  const out: string[] = [];
  if (generations <= 0) out.push(rootId);
  for (const [id, depth] of desc)
    if (depth === generations && (g.children.get(id) ?? []).length) out.push(id);
  return out;
}

/** Everyone who has children, so collapsing them all folds the tree down to the centered person. */
export function collapseAllIds(g: Graph): string[] {
  return [...g.children.entries()].filter(([, kids]) => kids.length).map(([id]) => id);
}
