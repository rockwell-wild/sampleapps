import calcTree from "relatives-tree";
import type { Node as RtNode } from "relatives-tree/lib/types";
import { ancestorsOf, buildGraph, type Graph } from "./graph";
import type { TreeData } from "./types";

export type ViewMode = "family" | "ancestors" | "descendants";

export interface LayoutOptions {
  rootId: string;
  mode: ViewMode;
  /** People whose descendants are hidden. */
  collapsed?: ReadonlySet<string>;
}

export interface PlacedPerson {
  id: string;
  /** Position in layout cells; one person card is 2 x 2 cells. */
  left: number;
  top: number;
  /** True when this person has children that are currently hidden by a collapse. */
  hiddenChildren: number;
}

export interface TreeLayout {
  nodes: PlacedPerson[];
  /** Line segments [x1, y1, x2, y2] in layout cells. */
  connectors: Array<readonly [number, number, number, number]>;
  width: number;
  height: number;
  /** Parent links that were ignored for drawing because they form a loop. */
  ignoredLinks: Array<{ child: string; parent: string }>;
  /** Partner links ignored for drawing because one person is the other's ancestor. */
  ignoredPartners: Array<[string, string]>;
  /** "engine" = relatives-tree; "fallback" = simple generation grid, used when the data is not a clean family structure. */
  engine: "engine" | "fallback";
}

export const EMPTY_LAYOUT: TreeLayout = {
  nodes: [],
  connectors: [],
  width: 0,
  height: 0,
  ignoredLinks: [],
  ignoredPartners: [],
  engine: "fallback",
};

/** Finds parent links that close a loop (DFS back edges). The layout library hangs on cycles, so these are dropped before layout. */
export function findLoopLinks(
  g: Graph,
  ids: Iterable<string>,
): Array<{ child: string; parent: string }> {
  const color = new Map<string, 1 | 2>(); // 1 = on the current path, 2 = finished
  const bad: Array<{ child: string; parent: string }> = [];
  for (const start of ids) {
    if (color.has(start)) continue;
    const stack: Array<{ id: string; i: number }> = [{ id: start, i: 0 }];
    color.set(start, 1);
    while (stack.length) {
      const top = stack[stack.length - 1]!;
      const ps = g.parents.get(top.id) ?? [];
      if (top.i >= ps.length) {
        color.set(top.id, 2);
        stack.pop();
        continue;
      }
      const p = ps[top.i++]!;
      const c = color.get(p.id);
      if (c === 1) bad.push({ child: top.id, parent: p.id });
      else if (c === undefined) {
        color.set(p.id, 1);
        stack.push({ id: p.id, i: 0 });
      }
    }
  }
  return bad;
}

const key = (a: string, b: string) => `${a}\u0000${b}`;

/**
 * Lays the tree out around a focus person using relatives-tree. Handles couples, remarriage,
 * half-siblings and adoption. Always terminates: loops are cut first, input is made symmetric,
 * and only people reachable from the focus are passed in.
 */
export function layoutTree(
  data: TreeData,
  opts: LayoutOptions,
  graph: Graph = buildGraph(data),
): TreeLayout {
  const root = data.people[opts.rootId];
  if (!root) return EMPTY_LAYOUT;
  const collapsed = opts.collapsed ?? new Set<string>();

  const loops = findLoopLinks(graph, Object.keys(data.people));
  const loopSet = new Set(loops.map((l) => key(l.child, l.parent)));
  // A partner who is also the other's ancestor (data entry slip) makes the library loop forever, so skip those links.
  const badPartner = new Set<string>();
  const ignoredPartners: Array<[string, string]> = [];
  for (const [a, links] of graph.partners) {
    const anc = ancestorsOf(graph, a, { includeStep: true });
    for (const l of links) {
      if (anc.has(l.id) || ancestorsOf(graph, l.id, { includeStep: true }).has(a)) {
        if (!badPartner.has(key(a, l.id))) ignoredPartners.push([a, l.id]);
        badPartner.add(key(a, l.id));
        badPartner.add(key(l.id, a));
      }
    }
  }
  // The library also loops on partner rings (A-B, B-C, C-A) and on partners who are siblings. Keep
  // the partner graph a forest, preferring current partnerships over ended ones, and skip sibling pairs.
  const uf = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while ((uf.get(r) ?? r) !== r) r = uf.get(r)!;
    uf.set(x, r);
    return r;
  };
  const pairs: Array<{ a: string; b: string; ended: boolean }> = [];
  for (const [a, links] of graph.partners)
    for (const l of links)
      if (a < l.id && !badPartner.has(key(a, l.id))) pairs.push({ a, b: l.id, ended: l.ended });
  pairs.sort((x, y) => Number(x.ended) - Number(y.ended));
  const sharesParent = (a: string, b: string) => {
    const pa = new Set((graph.parents.get(a) ?? []).map((p) => p.id));
    return (graph.parents.get(b) ?? []).some((p) => pa.has(p.id));
  };
  for (const { a, b } of pairs) {
    if (badPartner.has(key(a, b))) continue;
    const ra = find(a);
    const rb = find(b);
    if (ra === rb || sharesParent(a, b)) {
      badPartner.add(key(a, b));
      badPartner.add(key(b, a));
      ignoredPartners.push([a, b]);
    } else uf.set(ra, rb);
  }
  const partnersOf = (id: string) =>
    (graph.partners.get(id) ?? []).filter((p) => !badPartner.has(key(id, p.id)));
  const parentsOf = (id: string) =>
    (graph.parents.get(id) ?? []).filter((p) => !loopSet.has(key(id, p.id)));
  const childrenOf = (id: string) =>
    (collapsed.has(id) ? [] : (graph.children.get(id) ?? [])).filter(
      (c) => !loopSet.has(key(c.id, id)),
    );

  // Which people to show.
  const show = new Set<string>([opts.rootId]);
  const queue: string[] = [opts.rootId];
  const visit = (id: string) => {
    if (!show.has(id)) {
      show.add(id);
      queue.push(id);
    }
  };
  const up = opts.mode !== "descendants";
  const down = opts.mode !== "ancestors";
  // Pass 1: direct lines.
  const lineage = new Set<string>([opts.rootId]);
  const walk = (start: string, next: (id: string) => string[]) => {
    const q = [start];
    while (q.length) {
      const cur = q.pop()!;
      for (const n of next(cur)) {
        if (lineage.has(n)) continue;
        lineage.add(n);
        q.push(n);
      }
    }
  };
  if (up) walk(opts.rootId, (id) => parentsOf(id).map((p) => p.id));
  if (down) walk(opts.rootId, (id) => childrenOf(id).map((c) => c.id));
  for (const id of lineage) visit(id);
  // Pass 2: partners of everyone shown, so couples are drawn together (and, in family view, siblings of the line).
  for (const id of [...show]) for (const p of partnersOf(id)) show.add(p.id);
  if (opts.mode === "family") {
    for (const id of [...lineage]) {
      for (const p of parentsOf(id)) for (const s of childrenOf(p.id)) show.add(s.id);
    }
  }
  // Collapsed people keep their partner but hide their own descendants (handled by childrenOf).

  const hiddenChildren = (id: string) =>
    collapsed.has(id)
      ? (graph.children.get(id) ?? []).filter((c) => !loopSet.has(key(c.id, id)) && !show.has(c.id))
          .length
      : 0;

  // Gender is cosmetic for layout. Unknown sex alternates inside a couple so they sit side by side.
  const genderOf = (id: string): "male" | "female" => {
    const s = data.people[id]!.sex;
    if (s === "M") return "male";
    if (s === "F") return "female";
    const partner = partnersOf(id)?.find((p) => show.has(p.id));
    const ps = partner ? data.people[partner.id]!.sex : "U";
    if (ps === "M") return "female";
    if (ps === "F") return "male";
    return partner && partner.id < id ? "female" : "male";
  };

  const nodes = new Map<
    string,
    {
      id: string;
      gender: "male" | "female";
      parents: Map<string, string>;
      children: Map<string, string>;
      siblings: Map<string, string>;
      spouses: Map<string, string>;
    }
  >();
  for (const id of show)
    nodes.set(id, {
      id,
      gender: genderOf(id),
      parents: new Map(),
      children: new Map(),
      siblings: new Map(),
      spouses: new Map(),
    });
  const relType = (pedigree: string) => (pedigree === "birth" ? "blood" : "adopted");

  for (const id of show) {
    const n = nodes.get(id)!;
    for (const p of parentsOf(id)) {
      if (!show.has(p.id) || p.id === id) continue;
      // Symmetric: only link if the parent also lists this child (collapse may have removed it).
      if (collapsed.has(p.id)) continue;
      n.parents.set(p.id, relType(p.pedigree));
      nodes.get(p.id)!.children.set(id, relType(p.pedigree));
    }
    for (const sp of partnersOf(id)) {
      if (!show.has(sp.id) || sp.id === id) continue;
      const t = sp.ended ? "divorced" : "married";
      // A pair that is married in one family and ended in another keeps the live relation.
      if (n.spouses.get(sp.id) !== "married") n.spouses.set(sp.id, t);
      if (nodes.get(sp.id)!.spouses.get(id) !== "married") nodes.get(sp.id)!.spouses.set(id, t);
    }
  }
  for (const n of nodes.values()) {
    const full = new Set(n.parents.keys());
    for (const pid of n.parents.keys()) {
      for (const sib of nodes.get(pid)!.children.keys()) {
        if (sib === n.id) continue;
        const sn = nodes.get(sib)!;
        const sharesAll = [...full].every((p) => sn.parents.has(p));
        const t = sharesAll ? "blood" : "half";
        n.siblings.set(sib, t);
        sn.siblings.set(n.id, t);
      }
    }
  }

  // Keep only what is reachable from the root after pruning, so the library never sees stray islands.
  const reach = new Set<string>([opts.rootId]);
  const rq = [opts.rootId];
  while (rq.length) {
    const n = nodes.get(rq.pop()!)!;
    for (const m of [n.parents, n.children, n.spouses, n.siblings])
      for (const id of m.keys()) {
        if (reach.has(id)) continue;
        reach.add(id);
        rq.push(id);
      }
  }
  const input: RtNode[] = [...reach].map((id) => {
    const n = nodes.get(id)!;
    const list = (m: Map<string, string>) =>
      [...m]
        .filter(([k]) => reach.has(k))
        .map(([k, type]) => ({ id: k, type })) as RtNode["parents"] as never;
    return {
      id,
      gender: n.gender,
      parents: list(n.parents),
      children: list(n.children),
      siblings: list(n.siblings),
      spouses: list(n.spouses),
    } as RtNode;
  });

  // Only hand the library clean structure. For anything it is known to choke on (loops, partner
  // rings, partners who are ancestors or siblings) it can loop forever, so use the fallback grid.
  const clean = loops.length === 0 && ignoredPartners.length === 0;
  let out: ReturnType<typeof calcTree> | null = null;
  if (clean) {
    // relatives-tree throws for some inputs when the focus is the partner in a couple with children.
    // The set of people is identical whichever member of a couple is the layout root, so try partners next.
    const candidates = [
      opts.rootId,
      ...partnersOf(opts.rootId)
        .map((p) => p.id)
        .filter((id) => reach.has(id)),
      ...reach,
    ];
    for (const c of new Set(candidates)) {
      try {
        const r = calcTree(input, { rootId: c });
        if (r.nodes.length >= reach.size) {
          out = r;
          break;
        }
      } catch {
        /* try the next candidate */
      }
    }
  }
  if (!out) {
    const fb = fallbackLayout(input, opts.rootId);
    return {
      nodes: fb.nodes.map((n) => ({ ...n, hiddenChildren: hiddenChildren(n.id) })),
      connectors: fb.connectors,
      width: fb.width,
      height: fb.height,
      ignoredLinks: loops,
      ignoredPartners,
      engine: "fallback",
    };
  }
  const seen = new Set<string>();
  const placed: PlacedPerson[] = [];
  for (const n of out.nodes) {
    if (seen.has(n.id)) continue;
    seen.add(n.id);
    placed.push({ id: n.id, left: n.left, top: n.top, hiddenChildren: hiddenChildren(n.id) });
  }
  return {
    nodes: placed,
    connectors: out.connectors.map((c) => [c[0], c[1], c[2], c[3]] as const),
    width: out.canvas.width,
    height: out.canvas.height,
    ignoredLinks: loops,
    ignoredPartners,
    engine: "engine",
  };
}

/**
 * Simple, always-terminating layout: one row per generation, partners side by side, elbow lines
 * from each child up to its parents. Used when the data is too irregular for the layout library.
 */
export function fallbackLayout(
  input: readonly RtNode[],
  rootId: string,
): {
  nodes: Array<{ id: string; left: number; top: number }>;
  connectors: Array<readonly [number, number, number, number]>;
  width: number;
  height: number;
} {
  const ids = input.map((n) => n.id);
  const byId = new Map(input.map((n) => [n.id, n]));
  const gen = new Map<string, number>(ids.map((id) => [id, 0]));
  // Generation = longest chain of parents above. Bounded passes keep it terminating on any input.
  for (let pass = 0; pass < ids.length + 1; pass++) {
    let changed = false;
    for (const n of input) {
      for (const p of n.parents) {
        const want = (gen.get(p.id) ?? 0) + 1;
        if (byId.has(p.id) && want > gen.get(n.id)! && want <= ids.length) {
          gen.set(n.id, want);
          changed = true;
        }
      }
      for (const sp of n.spouses) {
        const hi = Math.max(gen.get(n.id)!, gen.get(sp.id) ?? 0);
        if (
          byId.has(sp.id) &&
          (gen.get(n.id) !== hi || gen.get(sp.id) !== hi) &&
          hi <= ids.length
        ) {
          gen.set(n.id, hi);
          gen.set(sp.id, hi);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  // Discovery order from the focus keeps relatives near each other.
  const order: string[] = [];
  const seen = new Set<string>();
  const q = [rootId, ...ids];
  while (q.length) {
    const id = q.shift()!;
    if (seen.has(id) || !byId.has(id)) continue;
    seen.add(id);
    order.push(id);
    const n = byId.get(id)!;
    for (const r of [...n.spouses, ...n.parents, ...n.children])
      if (!seen.has(r.id)) q.unshift(r.id);
  }
  const rows = new Map<number, string[]>();
  const placedIds = new Set<string>();
  for (const id of order) {
    if (placedIds.has(id)) continue;
    const row = rows.get(gen.get(id)!) ?? [];
    rows.set(gen.get(id)!, row);
    const group = [
      id,
      ...byId
        .get(id)!
        .spouses.map((s) => s.id)
        .filter((s) => gen.get(s) === gen.get(id)),
    ];
    for (const g of group) {
      if (placedIds.has(g)) continue;
      placedIds.add(g);
      row.push(g);
    }
  }
  const pos = new Map<string, { left: number; top: number }>();
  let width = 0;
  for (const [g, row] of rows)
    row.forEach(
      (id, i) => (pos.set(id, { left: i * 3, top: g * 4 }), (width = Math.max(width, i * 3 + 2))),
    );
  const connectors: Array<readonly [number, number, number, number]> = [];
  for (const n of input) {
    const c = pos.get(n.id)!;
    for (const p of n.parents) {
      const pp = pos.get(p.id);
      if (!pp || pp.top >= c.top) continue;
      const midY = c.top - 1;
      connectors.push(
        [c.left + 1, c.top, c.left + 1, midY],
        [Math.min(c.left, pp.left) + 1, midY, Math.max(c.left, pp.left) + 1, midY],
        [pp.left + 1, midY, pp.left + 1, pp.top + 2],
      );
    }
    for (const sp of n.spouses) {
      const sq = pos.get(sp.id);
      if (sq && n.id < sp.id && sq.top === c.top)
        connectors.push([
          Math.min(c.left, sq.left) + 2,
          c.top + 1,
          Math.max(c.left, sq.left),
          c.top + 1,
        ]);
    }
  }
  const height = Math.max(0, ...[...pos.values()].map((p) => p.top + 2));
  return { nodes: [...pos].map(([id, p]) => ({ id, ...p })), connectors, width, height };
}
