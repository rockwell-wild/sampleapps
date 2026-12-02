import {
  emptyEvent,
  newPerson,
  treeSchema,
  type Family,
  type Pedigree,
  type Person,
  type PartnerKind,
  type Sex,
  type TreeData,
} from "./types";

/**
 * A fictional family used to demo the app. Every name, date and place is invented; any
 * resemblance to real people is coincidental. The sample covers: remarriage, half-siblings,
 * adoption, a step-child, a single parent, a childless couple and a same-sex couple.
 */

export const SAMPLE_FOCUS_ID = "pell";

type P = [
  id: string,
  given: string,
  surname: string,
  sex: Sex,
  born: string,
  died: string,
  place: string,
  notes?: string,
];

const PEOPLE: P[] = [
  [
    "hollis",
    "Hollis",
    "Quillfeather",
    "M",
    "1921",
    "1999",
    "Marrowby",
    "Invented patriarch of the sample family. Ran a clock repair shop.",
  ],
  [
    "marna",
    "Marna",
    "Thistledown",
    "F",
    "1924",
    "2010",
    "Lower Wick",
    "Grew prize-winning gooseberries.",
  ],
  ["edric", "Edric", "Quillfeather", "M", "1946", "", "Marrowby"],
  ["linnea", "Linnea", "Quillfeather", "F", "1949", "", "Marrowby"],
  ["orrin", "Orrin", "Quillfeather", "M", "1952", "", "Marrowby"],
  [
    "sabine",
    "Sabine",
    "Brightwater",
    "F",
    "1948",
    "",
    "Saltmere",
    "First wife of Edric. The marriage ended in 1979.",
  ],
  ["tove", "Tove", "Oakhallow", "F", "about 1955", "", "Eastholm"],
  ["corwin", "Corwin", "Aldervane", "M", "1947", "2015", "Greywick"],
  [
    "delphine",
    "Delphine",
    "Pennywhistle",
    "F",
    "1954",
    "",
    "Saltmere",
    "Married to Orrin. They have no children.",
  ],
  ["pell", "Pell", "Quillfeather", "F", "1972", "", "Marrowby"],
  ["wren", "Wren", "Quillfeather", "F", "1975", "", "Marrowby"],
  [
    "juniper",
    "Juniper",
    "Quillfeather",
    "U",
    "1983",
    "",
    "Eastholm",
    "Half-sibling of Pell and Wren.",
  ],
  [
    "wick",
    "Wick",
    "Oakhallow",
    "M",
    "1978",
    "",
    "Eastholm",
    "Tove's son from an earlier relationship, a stepchild of Edric.",
  ],
  ["maris", "Maris", "Aldervane", "F", "1974", "", "Greywick"],
  ["teo", "Teo", "Aldervane", "M", "1977", "", "Greywick"],
  ["ivo", "Ivo", "Larkspur", "M", "1970", "", "Northdale"],
  ["anselm", "Anselm", "Rue", "M", "1972", "", "Northdale"],
  ["jory", "Jory", "Lark", "M", "1979", "", "Saltmere"],
  ["nell", "Nell", "Larkspur", "F", "2000", "", "Marrowby"],
  ["kit", "Kit", "Larkspur", "U", "2004", "", "Marrowby", "Adopted by Pell and Ivo."],
  ["sol", "Sol", "Quillfeather", "M", "2005", "", "Marrowby", "Wren's son."],
  ["fen", "Fen", "Rue", "M", "2001", "", "Greywick"],
  ["ottilie", "Ottilie", "Rue", "F", "2004", "", "Greywick"],
  ["pip", "Pip", "Aldervane", "U", "2012", "", "Saltmere", "Adopted by Teo and Jory."],
  ["marlo", "Marlo", "Hesper", "M", "2000", "", "Northdale"],
  ["bea", "Bea", "Hesper", "F", "2024", "", "Marrowby"],
];

type Fam = [
  id: string,
  partners: string[],
  kind: PartnerKind,
  ended: boolean,
  marriage: string,
  kids: Array<string | [string, Pedigree]>,
];
const FAMILIES: Fam[] = [
  ["f1", ["hollis", "marna"], "married", false, "1944", ["edric", "linnea", "orrin"]],
  ["f2", ["edric", "sabine"], "married", true, "1970", ["pell", "wren"]],
  ["f3", ["edric", "tove"], "married", false, "1981", ["juniper"]],
  ["f4", ["corwin", "linnea"], "married", false, "1972", ["maris", "teo"]],
  ["f5", ["orrin", "delphine"], "married", false, "1978", []],
  ["f6", ["pell", "ivo"], "married", false, "1998", ["nell", ["kit", "adopted"]]],
  ["f7", ["wren"], "unknown", false, "", ["sol"]],
  ["f8", ["maris", "anselm"], "married", false, "1999", ["fen", "ottilie"]],
  ["f9", ["teo", "jory"], "married", false, "2010", [["pip", "adopted"]]],
  ["f10", ["nell", "marlo"], "partner", false, "", ["bea"]],
  ["f11", ["tove"], "unknown", false, "", ["wick"]],
];

export function sampleTree(): TreeData {
  const people: Record<string, Person> = {};
  for (const [id, given, surname, sex, born, died, place, notes] of PEOPLE) {
    people[id] = newPerson(id, {
      given,
      surname,
      sex,
      birth: { date: born, place },
      death: { date: died, place: died ? place : "" },
      notes: notes ?? "",
    });
  }
  const families: Record<string, Family> = {};
  for (const [id, partners, kind, ended, marriage, kids] of FAMILIES) {
    families[id] = {
      id,
      partners,
      kind,
      ended,
      marriage: { ...emptyEvent(), date: marriage },
      children: kids.map((k) =>
        typeof k === "string"
          ? { personId: k, pedigree: "birth" as const }
          : { personId: k[0], pedigree: k[1] },
      ),
    };
  }
  return treeSchema.parse({ version: 1, sample: true, people, families });
}
