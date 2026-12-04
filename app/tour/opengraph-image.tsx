import { OG_SIZE, OG_TYPE, ogCard } from "@/lib/og";

export const alt = "Guided tour: the main path of each sample app in about seven minutes";
export const size = OG_SIZE;
export const contentType = OG_TYPE;

export default function Image() {
  return ogCard({
    kicker: "SAMPLE APPS",
    title: "Guided tour",
    subtitle:
      "The main path of each app in about seven minutes: price trace, redline then sign, amendment.",
    tags: ["Quote-to-Cash", "Family Tree"],
  });
}
