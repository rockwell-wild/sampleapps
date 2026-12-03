import {
  newPerson,
  treeSchema,
  type Family,
  type Person,
  type Source,
  type TreeData,
} from "./types";

/**
 * A small, fictional family used to demonstrate the research layer: every fact has a confidence tier
 * and a source, secondary sources are never "confirmed", and living people carry no dates. All names,
 * places and records are made up.
 */
export const SOURCED_FOCUS_ID = "p03";

const SOURCES: Source[] = [
  {
    id: "s1",
    title: "U.S. Federal Census (1920/1930), household schedules",
    kind: "primary",
    note: "Fictional example record.",
  },
  {
    id: "s2",
    title: "Obituaries (local newspaper archive)",
    kind: "primary",
    note: "Fictional example record.",
  },
  {
    id: "s3",
    title: "Family account written by a relative",
    kind: "secondary",
    note: "Recollection, not backed by a record. Always tier 'unverified'.",
  },
  {
    id: "s4",
    title: "Find a Grave memorial pages",
    kind: "secondary",
    note: "Compiled by volunteers. Probable until the underlying record is found.",
  },
  {
    id: "s5",
    title: "Public member tree on a genealogy site",
    kind: "secondary",
    note: "Someone else's compiled tree. 'Possible' at best.",
  },
];

const PEOPLE: Array<Partial<Person> & { id: string }> = [
  {
    id: "p01",
    given: "Harold",
    surname: "Sample",
    sex: "M",
    birth: {
      date: "1890",
      place: "Leeds, England",
      conf: "confirmed",
      src: "s1",
    },
    death: {
      date: "1962",
      place: "Springfield, Illinois",
      conf: "confirmed",
      src: "s2",
    },
    notes: "Arrived in the US in 1912 (ship manifest not yet located).",
  },
  {
    id: "p02",
    given: "Edith Moore",
    surname: "Sample",
    sex: "F",
    birth: {
      date: "1894",
      place: "Springfield, Illinois",
      conf: "probable",
      src: "s1",
    },
    death: {
      date: "1971",
      place: "Springfield, Illinois",
      conf: "probable",
      src: "s4",
    },
  },
  {
    id: "p03",
    given: "Walter",
    surname: "Sample",
    sex: "M",
    birth: {
      date: "1918",
      place: "Springfield, Illinois",
      conf: "confirmed",
      src: "s1",
    },
    death: {
      date: "1990",
      place: "Tucson, Arizona",
      conf: "confirmed",
      src: "s2",
    },
    notes:
      "Served in the Army, 1942-1945. Service record not yet found; the claim comes from the family account.",
    noteConf: "unverified",
    noteSrc: "s3",
  },
  {
    id: "p04",
    given: "Ruth Alder",
    surname: "Sample",
    sex: "F",
    birth: {
      date: "1921",
      place: "Peoria, Illinois",
      conf: "probable",
      src: "s1",
    },
    death: {
      date: "2005",
      place: "Tucson, Arizona",
      conf: "confirmed",
      src: "s2",
    },
  },
  {
    id: "p05",
    given: "Clara Sample",
    surname: "Dunn",
    sex: "F",
    birth: {
      date: "1921",
      place: "Springfield, Illinois",
      conf: "confirmed",
      src: "s1",
    },
    death: {
      date: "1999",
      place: "Chicago, Illinois",
      conf: "probable",
      src: "s4",
    },
  },
  {
    id: "p06",
    given: "Frank",
    surname: "Dunn",
    sex: "M",
    birth: {
      date: "1919",
      place: "Chicago, Illinois",
      conf: "possible",
      src: "s5",
    },
    death: {
      date: "1980",
      place: "Chicago, Illinois",
      conf: "probable",
      src: "s4",
    },
    notes: "Birth year comes from a member tree only. Needs a record.",
  },
  {
    id: "p07",
    given: "Leo",
    surname: "Sample",
    sex: "M",
    birth: {
      date: "1925",
      place: "Springfield, Illinois",
      conf: "confirmed",
      src: "s1",
    },
    death: {
      date: "1944",
      place: "Normandy, France",
      conf: "probable",
      src: "s4",
    },
    notes: "Died in WWII. No known spouse or children.",
  },
  {
    id: "p08",
    given: "Daniel",
    surname: "Sample",
    sex: "M",
    birth: {
      date: "1946",
      place: "Springfield, Illinois",
      conf: "confirmed",
      src: "s2",
    },
    death: {
      date: "2019",
      place: "Tucson, Arizona",
      conf: "confirmed",
      src: "s2",
    },
  },
  {
    id: "p09",
    given: "Maria Ortiz",
    surname: "Sample",
    sex: "F",
    living: true,
  },
  {
    id: "p10",
    given: "Susan",
    surname: "Sample",
    sex: "F",
    living: true,
  },
  {
    id: "p11",
    given: "Peter",
    surname: "Dunn",
    sex: "M",
    birth: {
      date: "1948",
      place: "Chicago, Illinois",
      conf: "confirmed",
      src: "s2",
    },
    death: {
      date: "2015",
      place: "Chicago, Illinois",
      conf: "confirmed",
      src: "s2",
    },
  },
  {
    id: "p12",
    given: "Nora Quinn",
    surname: "Dunn",
    sex: "F",
    living: true,
  },
  {
    id: "p13",
    given: "Grace",
    surname: "Dunn",
    sex: "F",
    living: true,
  },
  {
    id: "p14",
    given: "Alex",
    surname: "Sample",
    sex: "M",
    living: true,
  },
  {
    id: "p15",
    given: "Taylor",
    surname: "Sample",
    sex: "F",
    living: true,
  },
  {
    id: "p16",
    given: "Jamie",
    surname: "Dunn",
    sex: "F",
    living: true,
  },
  {
    id: "p17",
    given: "Marcus",
    surname: "Webb",
    sex: "M",
    living: true,
    notes:
      "Spouse of Susan. Parents unknown. Deliberately left with no parent edge and no children.",
  },
];

const FAMILIES: Array<{ id: string; partners: string[]; children: string[] }> = [
  {
    id: "f1",
    partners: ["p01", "p02"],
    children: ["p03", "p05", "p07"],
  },
  {
    id: "f2",
    partners: ["p03", "p04"],
    children: ["p08", "p10"],
  },
  {
    id: "f3",
    partners: ["p05", "p06"],
    children: ["p11", "p13"],
  },
  {
    id: "f4",
    partners: ["p08", "p09"],
    children: ["p14", "p15"],
  },
  {
    id: "f5",
    partners: ["p10", "p17"],
    children: [],
  },
  {
    id: "f6",
    partners: ["p11", "p12"],
    children: ["p16"],
  },
];

export function sourcedSampleTree(): TreeData {
  const people: Record<string, Person> = {};
  for (const p of PEOPLE) people[p.id] = newPerson(p.id, structuredClone(p));
  const families: Record<string, Family> = {};
  for (const f of FAMILIES) {
    families[f.id] = {
      id: f.id,
      partners: f.partners,
      kind: "married",
      ended: false,
      marriage: { date: "", place: "" },
      children: f.children.map((personId) => ({ personId, pedigree: "birth" as const })),
    };
  }
  const sources: Record<string, Source> = {};
  for (const s of SOURCES) sources[s.id] = { ...s };
  return treeSchema.parse({ version: 1, sample: true, people, families, sources });
}
