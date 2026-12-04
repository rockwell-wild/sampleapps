import "@/lib/zod-config";
import { z } from "zod";

/**
 * Family tree data model, GEDCOM-shaped: people, plus families (a set of up to two partners and
 * their children). Half-siblings, remarriage, adoption and single parents all fall out of this
 * without special cases. Everything is plain JSON so it can live in IndexedDB and be exported.
 */

export const LIMITS = {
  people: 1000,
  families: 1500,
  childrenPerFamily: 40,
  notes: 2000,
  name: 80,
  place: 120,
  date: 60,
  photoChars: 200_000,
  sources: 100,
  logEntries: 50,
  logText: 500,
} as const;

const id = z.string().regex(/^[A-Za-z0-9_-]{1,40}$/);
/** How well a fact is supported. Confirmed needs a primary record (see auditSources). */
export const TIERS = ["confirmed", "probable", "possible", "unverified"] as const;
export type Tier = (typeof TIERS)[number];

const lifeEvent = z.strictObject({
  /** Free text: "12 Mar 1931", "about 1950", "between 1920 and 1925". */
  date: z.string().max(LIMITS.date),
  place: z.string().max(LIMITS.place),
  /** Optional research metadata: how well supported the fact is, and which source says so. */
  conf: z.enum(TIERS).optional(),
  src: id.optional(),
});

export const sourceSchema = z.strictObject({
  id,
  title: z.string().max(160),
  /** Primary: an original record (census, vital record, obituary). Secondary: compiled or recollected. */
  kind: z.enum(["primary", "secondary"]),
  note: z.string().max(300),
});
export type Source = z.infer<typeof sourceSchema>;

const logEntry = z.strictObject({
  date: z.string().max(20),
  text: z.string().max(LIMITS.logText),
});

export const SEXES = ["M", "F", "U"] as const;
export const PEDIGREES = ["birth", "adopted", "foster", "step"] as const;
export const PARTNER_KINDS = ["married", "partner", "unknown"] as const;

export const personSchema = z.strictObject({
  id,
  given: z.string().max(LIMITS.name),
  surname: z.string().max(LIMITS.name),
  sex: z.enum(SEXES),
  birth: lifeEvent,
  death: lifeEvent,
  notes: z.string().max(LIMITS.notes),
  noteConf: z.enum(TIERS).optional(),
  noteSrc: id.optional(),
  /** Living people: dates, places, notes and photo are withheld on screen and in every export. */
  living: z.boolean().optional(),
  /** Dated research log: what was found, where, and what changed. */
  log: z.array(logEntry).max(LIMITS.logEntries).optional(),
  /** Small image as a data URL, stored only in this browser. */
  photo: z
    .string()
    .max(LIMITS.photoChars)
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/)
    .optional(),
});

export const familySchema = z.strictObject({
  id,
  partners: z.array(id).max(2),
  kind: z.enum(PARTNER_KINDS),
  /** True when the partnership has ended (divorce or separation). */
  ended: z.boolean(),
  marriage: lifeEvent,
  children: z
    .array(z.strictObject({ personId: id, pedigree: z.enum(PEDIGREES) }))
    .max(LIMITS.childrenPerFamily),
});

export const treeSchema = z.strictObject({
  version: z.literal(1),
  /** True while the visitor is looking at the built-in sample family rather than their own tree. */
  sample: z.boolean(),
  people: z.record(id, personSchema),
  families: z.record(id, familySchema),
  /** Source catalog used by the confidence tiers. Older saved trees have none. */
  sources: z.record(id, sourceSchema).default({}),
});

export type LifeEvent = z.infer<typeof lifeEvent>;
export type Sex = (typeof SEXES)[number];
export type Pedigree = (typeof PEDIGREES)[number];
export type PartnerKind = (typeof PARTNER_KINDS)[number];
export type Person = z.infer<typeof personSchema>;
export type Family = z.infer<typeof familySchema>;
export type TreeData = z.infer<typeof treeSchema>;

export const emptyEvent = (): LifeEvent => ({ date: "", place: "" });
export const emptyTree = (): TreeData => ({
  version: 1,
  sample: false,
  people: {},
  families: {},
  sources: {},
});

export function newPerson(id: string, over: Partial<Person> = {}): Person {
  return {
    id,
    given: "",
    surname: "",
    sex: "U",
    birth: emptyEvent(),
    death: emptyEvent(),
    notes: "",
    ...over,
  };
}

export const displayName = (p: Pick<Person, "given" | "surname">): string =>
  [p.given, p.surname]
    .map((s) => s.trim())
    .filter(Boolean)
    .join(" ") || "Unnamed person";
