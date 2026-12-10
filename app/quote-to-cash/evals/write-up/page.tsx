import { WriteUp } from "@/components/q2c/evals/write-up";
import { readWriteUp } from "@/lib/evals/published";
import { shareMeta } from "@/lib/site";

export const metadata = {
  title: "Deal desk write-up",
  ...shareMeta({
    title: "The deal desk agent: language for the model, money for code | Quote-to-Cash",
    description:
      "How the deal desk agent is built and measured: deterministic orchestration, three guardrail layers, the engine as the answer key, results and limits. Fictional data.",
    path: "/quote-to-cash/evals/write-up",
  }),
};

export default function Page() {
  return <WriteUp text={readWriteUp()} />;
}
