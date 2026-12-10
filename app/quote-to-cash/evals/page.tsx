import { EvalsView } from "@/components/q2c/evals/evals-view";
import { readResults } from "@/lib/evals/published";
import { shareMeta } from "@/lib/site";

export const metadata = {
  title: "Evals",
  ...shareMeta({
    title: "Deal desk evals | Quote-to-Cash",
    description:
      "How often the deal desk assistant turns a customer email into the right draft quote, by model, scorer and category. Fictional data.",
    path: "/quote-to-cash/evals",
  }),
};

export default function Page() {
  return <EvalsView r={readResults()} />;
}
