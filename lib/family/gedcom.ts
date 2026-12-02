import {
  LIMITS,
  emptyTree,
  newPerson,
  treeSchema,
  type Family,
  type Pedigree,
  type Person,
  type Source,
  type Tier,
  type TreeData,
} from "./types";
import { redactLiving } from "./privacy";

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
const CITE: Spec = { QUAY: true };
const EVENT: Spec = { DATE: true, PLAC: true, SOUR: CITE, _TIER: true };
/** Confidence tier <-> GEDCOM QUAY (certainty of the evidence, 0 to 3). */
const QUAY: Record<Tier, string> = {
  confirmed: "3",
  probable: "2",
  possible: "1",
  unverified: "0",
};
const TIER_OF_QUAY: Record<string, Tier> = {
  "3": "confirmed",
  "2": "probable",
  "1": "possible",
  "0": "unverified",
};
const TIER_SET = new Set<string>(Object.keys(QUAY));
const SUPPORTED: Record<string, Spec> = {
  INDI: {
    NAME: { GIVN: true, SURN: true },
    SEX: true,
    BIRT: EVENT,
    DEAT: EVENT,
    NOTE: { SOUR: CITE, _TIER: true },
    RESN: true,
    _LOG: { DATE: true },
    FAMC: { PEDI: true },
    FAMS: true,
  },
  FAM: { HUSB: true, WIFE: true, CHIL: true, MARR: EVENT, DIV: {} },
  SOUR: { TITL: true, NOTE: true, _KIND: true },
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
  const sourceRecs = roots.filter((r) => r.tag === "SOUR" && r.xref);
  if (sourceRecs.length > LIMITS.sources)
    throw new Error(
      `This file has ${sourceRecs.length} sources. The limit in this demo is ${LIMITS.sources}.`,
    );
  const srcIds = new Map<string, string>();
  const usedSrc = new Set<string>();
  for (const r of sourceRecs) srcIds.set(r.xref!, sanitizeId(r.xref!, usedSrc));

  for (const r of roots) {
    if (META.has(r.tag) || r.tag === "INDI" || r.tag === "FAM") continue;
    if (r.tag === "SOUR" && r.xref) continue;
    note(r.tag);
  }

  const tree = emptyTree();
  for (const r of sourceRecs) {
    walk(r, SUPPORTED.SOUR, "SOUR");
    const id = srcIds.get(r.xref!)!;
    const kind = first(r, "_KIND")?.value.trim().toLowerCase();
    tree.sources[id] = {
      id,
      title: first(r, "TITL")?.value.trim().slice(0, 160) ?? "",
      kind: kind === "primary" ? "primary" : "secondary",
      note: (first(r, "NOTE")?.value ?? "").slice(0, 300),
    };
  }
  /** Reads the source citation and tier under an event or note. Inline (non-record) citations are reported, not guessed. */
  const research = (n: Node | undefined): { conf?: Tier; src?: string } => {
    const out: { conf?: Tier; src?: string } = {};
    if (!n) return out;
    const cite = first(n, "SOUR");
    if (cite) {
      const sid = srcIds.get(cite.value.trim());
      if (sid) {
        out.src = sid;
        const q = first(cite, "QUAY")?.value.trim();
        if (q && TIER_OF_QUAY[q]) out.conf = TIER_OF_QUAY[q];
      } else note("SOUR (citations that are not source records)");
    }
    const t = first(n, "_TIER")?.value.trim().toLowerCase();
    if (t && TIER_SET.has(t)) out.conf = t as Tier;
    return out;
  };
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
        ...research(e),
      };
    };
    const noteNode = r.children.find((c) => c.tag === "NOTE" && !/^@.*@$/.test(c.value.trim()));
    const noteMeta = research(noteNode);
    const log = r.children
      .filter((c) => c.tag === "_LOG")
      .slice(0, LIMITS.logEntries)
      .map((c) => ({
        date: clip(first(c, "DATE")?.value.trim() ?? "", 20),
        text: clip(c.value, LIMITS.logText),
      }));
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
      ...(noteMeta.conf ? { noteConf: noteMeta.conf } : {}),
      ...(noteMeta.src ? { noteSrc: noteMeta.src } : {}),
      ...(first(r, "RESN")?.value.trim().toLowerCase() === "privacy" ? { living: true } : {}),
      ...(log.length ? { log } : {}),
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
        ...research(marr),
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

/** SOUR citation (with QUAY) under an event or note, or a custom _TIER when there is a tier but no source. */
function cite(
  out: string[],
  level: number,
  sources: Record<string, Source>,
  conf?: Tier,
  src?: string,
) {
  if (src && sources[src]) {
    out.push(`${level} SOUR ${x(src, "S")}`);
    if (conf) out.push(`${level + 1} QUAY ${QUAY[conf]}`);
  } else if (conf) out.push(`${level} _TIER ${conf}`);
}

/** Living people are exported by name only (the same redaction as the screen), with RESN privacy. */
export function serializeGedcom(full: TreeData): string {
  const data = redactLiving(full);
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
    if (p.living) out.push("1 RESN privacy");
    for (const [tag, e] of [
      ["BIRT", p.birth],
      ["DEAT", p.death],
    ] as const) {
      if (!e.date && !e.place) continue;
      out.push(`1 ${tag}`);
      if (e.date) out.push(`2 DATE ${e.date}`);
      if (e.place) out.push(`2 PLAC ${e.place}`);
      cite(out, 2, data.sources, e.conf, e.src);
    }
    if (p.notes) {
      pushValue(out, 1, "NOTE", p.notes);
      cite(out, 2, data.sources, p.noteConf, p.noteSrc);
    }
    for (const l of p.log ?? []) {
      pushValue(out, 1, "_LOG", l.text);
      if (l.date) out.push(`2 DATE ${l.date}`);
    }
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
      cite(out, 2, data.sources, f.marriage.conf, f.marriage.src);
    }
    if (f.ended) out.push("1 DIV Y");
  }
  for (const s of Object.values(data.sources)) {
    out.push(`0 ${x(s.id, "S")} SOUR`);
    if (s.title) out.push(`1 TITL ${s.title}`);
    out.push(`1 _KIND ${s.kind}`);
    if (s.note) pushValue(out, 1, "NOTE", s.note);
  }
  out.push("0 TRLR");
  return out.join("\n") + "\n";
}
