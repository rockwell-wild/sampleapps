import { OG_SIZE, OG_TYPE, ogCard } from "@/lib/og";

export const alt =
  "Quote-to-Cash: explainable pricing, contract redlines, click-to-sign and amendments";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default function Image() {
  return ogCard({
    kicker: "SAMPLE APP",
    title: "Quote-to-Cash",
    subtitle:
      "Explainable price traces, contract redlines, click-to-sign, and amendments with proration.",
    tags: ["Pricing engine", "Redlines", "REST API", "Assistant"],
  });
}
