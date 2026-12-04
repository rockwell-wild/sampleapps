import { OG_SIZE, OG_TYPE, ogCard } from "@/lib/og";

export const alt = "Family Tree Builder: a privacy-first family tree that runs in your browser";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default function Image() {
  return ogCard({
    kicker: "SAMPLE APP",
    title: "Family Tree Builder",
    subtitle:
      "Pan and zoom tree with couples, remarriage and adoption. Your data stays in your browser.",
    tags: ["Client-only", "IndexedDB", "GEDCOM 5.5.1"],
  });
}
