import { OG_SIZE, OG_TYPE, ogCard } from "@/lib/og";

export const alt = "Sample apps: a quote-to-cash demo and a privacy-first family tree";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default function Image() {
  return ogCard({
    kicker: "PORTFOLIO",
    title: "Sample apps",
    subtitle:
      "Two working apps: quote-to-cash with an explainable pricing engine, and a family tree that never leaves your browser.",
    tags: ["Next.js", "Quote-to-Cash", "Family Tree"],
  });
}
