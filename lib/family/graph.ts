import type { Family, Pedigree, TreeData } from "./types";

export interface ParentLink {
  id: string;
  pedigree: Pedigree;
  familyId: string;
}
export interface ChildLink {
  id: string;
  pedigree: Pedigree;
  familyId: string;
}
export interface PartnerLink {
  id: string;
  familyId: string;
  kind: Family["kind"];
  ended: boolean;
}

export interface Graph {
  parents: Map<string, ParentLink[]>;
  children: Map<string, ChildLink[]>;
  partners: Map<string, PartnerLink[]>;
  /** Families in which the person appears as a child (all pedigrees). */
  childOf: Map<string, string[]>;
}

const push = <K, V>(m: Map<K, V[]>, k: K, v: V) => {
  const a = m.get(k);
  if (a) a.push(v);
  else m.set(k, [v]);
};

/** Indexes the tree. Dangling ids (people that do not exist) are ignored, so a broken import cannot crash lookups. */
export function buildGraph(data: TreeData): Graph {
  const g: Graph = {
    parents: new Map(),
    children: new Map(),
    partners: new Map(),
    childOf: new Map(),
  };
  for (const f of Object.values(data.families)) {
    const partners = f.partners.filter((p, i) => data.people[p] && f.partners.indexOf(p) === i);
    for (const c of f.children) {
      if (!data.people[c.personId]) continue;
      push(g.childOf, c.personId, f.id);
      for (const p of partners) {
        if (p === c.personId) continue;
        push(g.parents, c.personId, { id: p, pedigree: c.pedigree, familyId: f.id });
        push(g.children, p, { id: c.personId, pedigree: c.pedigree, familyId: f.id });
      }
    }
    if (partners.length === 2) {
      push(g.partners, partners[0]!, {
        id: partners[1]!,
        familyId: f.id,
        kind: f.kind,
        ended: f.ended,
      });
      push(g.partners, partners[1]!, {
        id: partners[0]!,
        familyId: f.id,
        kind: f.kind,
        ended: f.ended,
      });
    }
  }
  return g;
}

/** Ancestors with their distance in generations. Cycle-safe (visited set), optionally limited to blood-like links. */
export function ancestorsOf(
  g: Graph,
  id: string,
  opts: { includeStep?: boolean; maxDepth?: number } = {},
): Map<string, number> {
  const out = new Map<string, number>();
  let frontier = [id];
  const seen = new Set([id]);
  for (let depth = 1; frontier.length && depth <= (opts.maxDepth ?? 64); depth++) {
    const next: string[] = [];
    for (const cur of frontier) {
      for (const p of g.parents.get(cur) ?? []) {
        if (!opts.includeStep && p.pedigree === "step") continue;
        if (seen.has(p.id)) continue;
        seen.add(p.id);
        out.set(p.id, depth);
        next.push(p.id);
      }
    }
    frontier = next;
  }
  return out;
}

export function descendantsOf(
  g: Graph,
  id: string,
  opts: { includeStep?: boolean; maxDepth?: number } = {},
): Map<string, number> {
  const out = new Map<string, number>();
  let frontier = [id];
  const seen = new Set([id]);
  for (let depth = 1; frontier.length && depth <= (opts.maxDepth ?? 64); depth++) {
    const next: string[] = [];
    for (const cur of frontier) {
      for (const c of g.children.get(cur) ?? []) {
        if (!opts.includeStep && c.pedigree === "step") continue;
        if (seen.has(c.id)) continue;
        seen.add(c.id);
        out.set(c.id, depth);
        next.push(c.id);
      }
    }
    frontier = next;
  }
  return out;
}

/** People who are their own ancestor (a parent/child cycle). */
export function peopleInCycles(data: TreeData, g: Graph = buildGraph(data)): string[] {
  return Object.keys(data.people).filter((id) => {
    const seen = new Set<string>();
    const stack = (g.parents.get(id) ?? []).map((p) => p.id);
    while (stack.length) {
      const cur = stack.pop()!;
      if (cur === id) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      for (const p of g.parents.get(cur) ?? []) stack.push(p.id);
    }
    return false;
  });
}
