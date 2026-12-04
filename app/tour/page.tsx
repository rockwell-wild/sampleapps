import Link from "next/link";
import { shareMeta } from "@/lib/site";
import { TourStepper } from "@/components/tour/tour-stepper";

export const metadata = {
  title: "Guided tour",
  ...shareMeta({
    title: "Guided tour",
    description: "A short walk through the main path of each sample app.",
    path: "/tour",
  }),
};

export default function TourPage() {
  return (
    <main id="main" className="mx-auto w-full max-w-4xl px-6 py-12">
      <p className="text-sm">
        <Link href="/" className="text-link underline underline-offset-4">
          All sample apps
        </Link>
      </p>
      <h1 className="mt-2 text-3xl font-bold">Guided tour</h1>
      <p className="mb-8 mt-3 max-w-2xl text-muted-foreground">
        The shortest path through each app, with what to notice at every step.
      </p>
      <TourStepper />
    </main>
  );
}
