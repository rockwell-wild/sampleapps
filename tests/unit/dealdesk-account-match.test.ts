import { describe, expect, it } from "vitest";
import {
  FUZZY_THRESHOLD,
  looseAccountKey,
  matchAccount,
  nameSimilarity,
} from "@/lib/dealdesk/account-match";

const acc = (name: string) => ({ id: name, name });
const SEEDED = [
  "Harborline Foods Co.",
  "Copperfield Health Partners",
  "Alderwick Education Trust",
  "Stonebridge Energy Corp.",
  "Ravenmoor Retail Group",
  "Kestrel Media Works",
  "Northgate Construction Ltd.",
  "Silverpine Biotech Inc.",
  "Asahigaoka Kogyo KK",
  "Lindenhain Logistik GmbH",
  "Thornby Maritime Ltd",
  "Quill Orchard Inc.",
  "Meridian Global Holdings",
  "Halden Freight GmbH",
  "Brightmoor Labs",
  "Corvane International Systems",
].map(acc);

const kind = (name: string) => matchAccount(name, SEEDED);
const matched = (name: string) => {
  const m = kind(name);
  return m.kind === "exact" || m.kind === "fuzzy" ? m.account.name : m.kind;
};

describe("matching a requested customer to an existing account", () => {
  it("matches exactly when case, punctuation and legal suffixes are all that differ", () => {
    expect(kind("HALDEN FREIGHT")).toMatchObject({ kind: "exact" });
    expect(kind("Silverpine Biotech, Inc")).toMatchObject({ kind: "exact" });
  });

  it("matches the same words written differently", () => {
    expect(looseAccountKey("The Corvane Intl. Systems")).toBe(
      looseAccountKey("Corvane International System"),
    );
    expect(matched("Corvane Intl Systems")).toBe("Corvane International Systems");
    expect(matched("Bright Moor Lab")).toBe("Brightmoor Labs");
    expect(matched("Kestrel Media Work")).toBe("Kestrel Media Works");
    expect(matched("Harborline Food")).toBe("Harborline Foods Co.");
  });

  it("matches a small typo, and says how close it was", () => {
    expect(kind("Halden Frieght")).toMatchObject({
      kind: "fuzzy",
      account: { name: "Halden Freight GmbH" },
    });
    expect(matched("Ravenmor Retail Group")).toBe("Ravenmoor Retail Group");
    const m = kind("Stonebrige Energy");
    expect(m.kind === "fuzzy" && m.score).toBeGreaterThanOrEqual(FUZZY_THRESHOLD);
  });

  it("does not stretch a name into a different customer", () => {
    for (const other of [
      "Halden Logistics",
      "Brightwater Labs",
      "Silverpine Pharma",
      "Northgate Health",
      "Meridian",
      "Quill",
      "Kestrel Media Works Japan",
    ])
      expect(matched(other), other).toBe("none");
    // Short names only match exactly: one letter is a different company.
    expect(nameSimilarity("Axon", "Avon")).toBe(0);
  });

  it("asks instead of guessing when two accounts are about as close", () => {
    const twins = [acc("Halden Freight"), acc("Halden Freights Ltd"), acc("Halden Fright")];
    const m = matchAccount("Halden Frieght", twins);
    expect(m.kind).toBe("ambiguous");
    expect(m.kind === "ambiguous" && m.candidates.length).toBeGreaterThanOrEqual(2);
    expect(matchAccount("Anything", [])).toEqual({ kind: "none" });
  });
});
