import { shareMeta } from "@/lib/site";
import { FamilyApp } from "@/components/family/family-app";

export const metadata = {
  title: "Family Tree Builder",
  ...shareMeta({
    title: "Family Tree Builder",
    description: "A privacy-first family tree builder. Your data never leaves your browser.",
    path: "/family-tree",
  }),
};

export default function Page() {
  return <FamilyApp />;
}
