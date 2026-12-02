import {
  LIMITS,
  emptyTree,
  newPerson,
  treeSchema,
  type Family,
  type Pedigree,
  type Person,
  type TreeData,
} from "./types";

/**
 * GEDCOM 5.5.1 import and export. Import is lenient (real files are messy) but never silent:
 * every tag we do not model is counted and reported, so the user knows what did not come across.
 * Everything runs in the browser; the file never leaves it.
 */

export const MAX_GEDCOM_CHARS = 5_000_000;

export interface GedcomImport {
  tree: TreeData;
  warnings: string[];
  stats: { people: number; families: number };
}

interface Node {
  level: number;
  xref: string | null;
  tag: string;
  value: string;
  children: Node[];
}

/** Tags we understand, by record type. `true` means a leaf we read, an object lists readable children. */
type Spec = { [tag: string]: Spec | true };
const EVENT: Spec = { DATE: true, PLAC: true };
const SUPPORTED: Record<string, Spec> = {
  INDI: {
    NAME: { GIVN: true, SURN: true },
    SEX: true,
    BIRT: EVENT,
    DEAT: EVENT,
    NOTE: true,
    FAMC: { PEDI: true },
    FAMS: true,
  },
  FAM: { HUSB: true, WIFE: true, CHIL: true, MARR: EVENT, DIV: {} },
};
/** Header/trailer/submitter carry file metadata, not family data, so they are not reported. */
const META = new Set(["HEAD", "TRLR", "SUBM"]);

function parseLines(text: string, warnings: string[]): Node[] {
  const roots: Node[] = [];
  const stack: Node[] = [];
  let bad = 0;
  for (const raw of text.replace(/^﻿/, "").split(/\r\n|\r|\n/)) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^(\d{1,2})\s+(?:(@[^@\s]+@)\s+)?([A-Za-z0-9_]+)(?:\s(.*))?$/.exec(line);
    if (!m) {
      bad++;
      continue;
    }
    const level = Number(m[1]);
    const tag = m[3]!.toUpperCase();
    const value = m[4] ?? "";
    if (tag === "CONT" || tag === "CONC") {
      const prev = stack[stack.length - 1];
      if (prev) prev.value += (tag === "CONT" ? "\n" : "") + value;
      continue;
    }
    const node: Node = { level, xref: m[2] ?? null, tag, value, children: [] };
    while (stack.length && stack[stack.length - 1]!.level >= level) stack.pop();
    const parent = stack[stack.length - 1];
    if (level === 0 || !parent) {
      if (level !== 0) {
        bad++;
        continue;
      }
      roots.push(node);
    } else parent.children.push(node);
    stack.push(node);
  }
  if (bad)
    warnings.push(
      `${bad} line${bad === 1 ? "" : "s"} could not be read and ${bad === 1 ? "was" : "were"} skipped.`,
    );
  return roots;
}

function sanitizeId(xref: string, used: Set<string>): string {
  const base =
    xref
      .replace(/^@|@$/g, "")
      .replace(/[^A-Za-z0-9_-]/g, "_")
      .slice(0, 36) || "x";
  let id = base;
  for (let n = 2; used.has(id); n++) id = `${base}_${n}`;
  used.add(id);
  return id;
}

const first = (n: Node, tag: string) => n.children.find((c) => c.tag === tag);

function parseName(n: Node): { given: string; surname: string } {
  const slash = /^(.*?)\s*\/([^/]*)\/?\s*(.*)$/.exec(n.value);
  let given = slash ? `${slash[1]} ${slash[3]}`.trim() : n.value.trim();
  let surname = slash ? slash[2]!.trim() : "";
  const g = first(n, "GIVN")?.value.trim();
  const s = first(n, "SURN")?.value.trim();
  if (!given && g) given = g;
  if (!surname && s) surname = s;
  return { given, surname };
}

export function parseGedcom(text: string): GedcomImport {
  const warnings: string[] = [];
  if (text.length > MAX_GEDCOM_CHARS)
    throw new Error("This GEDCOM file is too large to import (limit 5 MB).");
  const roots = parseLines(text, warnings);
  if (!roots.some((r) => r.tag === "HEAD") && !roots.some((r) => r.tag === "INDI"))
    throw new Error("This does not look like a GEDCOM file.");

  const unsupported = new Map<string, number>();
  const note = (path: string) => unsupported.set(path, (unsupported.get(path) ?? 0) + 1);
  const walk = (n: Node, spec: Spec | true | undefined, path: string) => {
    for (const c of n.children) {
      const s = spec && spec !== true ? spec[c.tag] : undefined;
      const p = `${path}.${c.tag}`;
      if (s === undefined) note(p);
      else walk(c, s, p);
    }
  };

  const used = new Set<string>();
  const ids = new Map<string, string>();
  const indis = roots.filter((r) => r.tag === "INDI" && r.xref);
  const fams = roots.filter((r) => r.tag === "FAM" && r.xref);
  if (indis.length > LIMITS.people)
    throw new Error(
      `This file has ${indis.length} people. The limit in this demo is ${LIMITS.people}.`,
    );
  if (fams.length > LIMITS.families)
    throw new Error(
      `This file has ${fams.length} families. The limit in this demo is ${LIMITS.families}.`,
    );
  for (const r of indis) ids.set(r.xref!, sanitizeId(r.xref!, used));
  const famIds = new Map<string, string>();
  const usedFam = new Set<string>();
  for (const r of fams) famIds.set(r.xref!, sanitizeId(r.xref!, usedFam));

  for (const r of roots) {
    if (META.has(r.tag) || r.tag === "INDI" || r.tag === "FAM") continue;
    note(r.tag);
  }

  const tree = emptyTree();
  const pedigreeByFamChild = new Map<string, Pedigree>();
  let truncated = 0;
  const clip = (s: string, max: number) => {
    if (s.length > max) truncated++;
    return s.slice(0, max);
  };

  for (const r of indis) {
    walk(r, SUPPORTED.INDI, "INDI");
    const id = ids.get(r.xref!)!;
    const nameNode = first(r, "NAME");
    const nm = nameNode ? parseName(nameNode) : { given: "", surname: "" };
    const sex = first(r, "SEX")?.value.trim().toUpperCase();
    const ev = (tag: string) => {
      const e = first(r, tag);
      return {
        date: clip(first(e ?? r, "DATE")?.value.trim() ?? "", LIMITS.date),
        place: clip(first(e ?? r, "PLAC")?.value.trim() ?? "", LIMITS.place),
      };
    };
    const notes = r.children
      .filter((c) => c.tag === "NOTE")
      .map((c) => c.value)
      .join("\n\n");
    if (r.children.some((c) => c.tag === "NOTE" && /^@.*@$/.test(c.value.trim())))
      note("INDI.NOTE (linked note records)");
    if (r.children.filter((c) => c.tag === "NAME").length > 1) note("INDI.NAME (additional names)");
    const person: Person = newPerson(id, {
      given: clip(nm.given, LIMITS.name),
      surname: clip(nm.surname, LIMITS.name),
      sex: sex === "M" || sex === "F" ? sex : "U",
      birth: nameNode || first(r, "BIRT") ? ev("BIRT") : { date: "", place: "" },
      death: first(r, "DEAT") ? ev("DEAT") : { date: "", place: "" },
      notes: clip(notes, LIMITS.notes),
    });
    tree.people[id] = person;
    for (const c of r.children.filter((c) => c.tag === "FAMC")) {
      const pedi = first(c, "PEDI")?.value.trim().toLowerCase();
      const famId = famIds.get(c.value.trim());
      if (!famId) continue;
      if (pedi === "adopted" || pedi === "foster") pedigreeByFamChild.set(`${famId}|${id}`, pedi);
      else if (pedi && pedi !== "birth") note(`INDI.FAMC.PEDI (${pedi}, imported as birth)`);
    }
  }

  let dangling = 0;
  for (const r of fams) {
    walk(r, SUPPORTED.FAM, "FAM");
    const id = famIds.get(r.xref!)!;
    const partners: string[] = [];
    for (const tag of ["HUSB", "WIFE"]) {
      for (const c of r.children.filter((x) => x.tag === tag)) {
        const pid = ids.get(c.value.trim());
        if (pid && partners.length < 2 && !partners.includes(pid)) partners.push(pid);
        else if (!pid) dangling++;
      }
    }
    const children: Family["children"] = [];
    for (const c of r.children.filter((x) => x.tag === "CHIL")) {
      const pid = ids.get(c.value.trim());
      if (!pid) dangling++;
      else if (
        !children.some((k) => k.personId === pid) &&
        children.length < LIMITS.childrenPerFamily
      )
        children.push({
          personId: pid,
          pedigree: pedigreeByFamChild.get(`${id}|${pid}`) ?? "birth",
        });
    }
    const marr = first(r, "MARR");
    tree.families[id] = {
      id,
      partners,
      kind: marr ? "married" : "unknown",
      ended: !!first(r, "DIV"),
      marriage: {
        date: clip(first(marr ?? r, "DATE")?.value.trim() ?? "", LIMITS.date),
        place: clip(first(marr ?? r, "PLAC")?.value.trim() ?? "", LIMITS.place),
      },
      children,
    };
  }

  if (dangling)
    warnings.push(
      `${dangling} reference${dangling === 1 ? "" : "s"} to people that are not in the file ${dangling === 1 ? "was" : "were"} dropped.`,
    );
  if (truncated)
    warnings.push(
      `${truncated} text value${truncated === 1 ? "" : "s"} exceeded the length limits and ${truncated === 1 ? "was" : "were"} shortened.`,
    );
  if (unsupported.size) {
    const items = [...unsupported].sort((a, b) => b[1] - a[1]).map(([p, n]) => `${p} (${n})`);
    warnings.push(`Not imported (unsupported in this demo): ${items.join(", ")}.`);
  }

  const parsed = treeSchema.safeParse(tree);
  if (!parsed.success) throw new Error("The file could not be converted into a valid tree.");
  return { tree: parsed.data, warnings, stats: { people: indis.length, families: fams.length } };
}

/* -------------------------------- export --------------------------------- */

function pushValue(out: string[], level: number, tag: string, value: string) {
  const lines = value.split(/\r\n|\r|\n/);
  const emit = (lvl: number, t: string, text: string) => {
    // Keep lines under the 255 character GEDCOM limit by splitting with CONC.
    let rest = text;
    let first = true;
    do {
      const chunk = rest.slice(0, 200);
      rest = rest.slice(200);
      out.push(first ? `${lvl} ${t}${chunk ? ` ${chunk}` : ""}` : `${level + 1} CONC ${chunk}`);
      first = false;
    } while (rest.length);
  };
  emit(level, tag, lines[0] ?? "");
  for (const l of lines.slice(1)) emit(level + 1, "CONT", l);
}

const x = (id: string, prefix: string) => `@${prefix}${id}@`;

export function serializeGedcom(data: TreeData): string {
  const out: string[] = [
    "0 HEAD",
    "1 SOUR sample-family-tree",
    "2 NAME Family Tree Builder (sample app)",
    "1 GEDC",
    "2 VERS 5.5.1",
    "2 FORM LINEAGE-LINKED",
    "1 CHAR UTF-8",
  ];
  const famcOf = new Map<string, Array<{ fam: string; pedigree: Pedigree }>>();
  const famsOf = new Map<string, string[]>();
  for (const f of Object.values(data.families)) {
    for (const c of f.children)
      (famcOf.get(c.personId) ?? famcOf.set(c.personId, []).get(c.personId)!).push({
        fam: f.id,
        pedigree: c.pedigree,
      });
    for (const p of f.partners) (famsOf.get(p) ?? famsOf.set(p, []).get(p)!).push(f.id);
  }
  for (const p of Object.values(data.people)) {
    out.push(`0 ${x(p.id, "I")} INDI`);
    out.push(`1 NAME ${p.given}${p.surname ? ` /${p.surname}/` : " //"}`);
    if (p.sex !== "U") out.push(`1 SEX ${p.sex}`);
    for (const [tag, e] of [
      ["BIRT", p.birth],
      ["DEAT", p.death],
    ] as const) {
      if (!e.date && !e.place) continue;
      out.push(`1 ${tag}`);
      if (e.date) out.push(`2 DATE ${e.date}`);
      if (e.place) out.push(`2 PLAC ${e.place}`);
    }
    if (p.notes) pushValue(out, 1, "NOTE", p.notes);
    for (const c of famcOf.get(p.id) ?? []) {
      out.push(`1 FAMC ${x(c.fam, "F")}`);
      if (c.pedigree === "adopted" || c.pedigree === "foster") out.push(`2 PEDI ${c.pedigree}`);
    }
    for (const f of famsOf.get(p.id) ?? []) out.push(`1 FAMS ${x(f, "F")}`);
  }
  for (const f of Object.values(data.families)) {
    out.push(`0 ${x(f.id, "F")} FAM`);
    f.partners.forEach((pid, i) => {
      const sex = data.people[pid]?.sex;
      out.push(`1 ${sex === "F" || (sex !== "M" && i === 1) ? "WIFE" : "HUSB"} ${x(pid, "I")}`);
    });
    for (const c of f.children) out.push(`1 CHIL ${x(c.personId, "I")}`);
    if (f.marriage.date || f.marriage.place || f.kind === "married") {
      out.push("1 MARR");
      if (f.marriage.date) out.push(`2 DATE ${f.marriage.date}`);
      if (f.marriage.place) out.push(`2 PLAC ${f.marriage.place}`);
    }
    if (f.ended) out.push("1 DIV Y");
  }
  out.push("0 TRLR");
  return out.join("\n") + "\n";
}
