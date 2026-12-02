import Link from "next/link";
import { AppCard } from "@/components/app-card";
import { buttonVariants } from "@/components/ui/button";

export default function Home() {
  return (
    <main id="main" className="mx-auto w-full max-w-5xl px-6 py-16">
      <header className="mb-12 max-w-2xl">
        <h1 className="text-4xl font-bold tracking-tight">Sample apps</h1>
        <p className="mt-4 text-lg text-muted-foreground">
          Two working demos built to show how I design and integrate business software. Everything
          is fictional and resets on demand.
        </p>
        <p className="mt-6">
          <Link href="/tour" className={buttonVariants({ variant: "outline" })}>
            Take the 2 minute guided tour
          </Link>
        </p>
      </header>
      <section aria-label="Sample apps" className="grid gap-6 md:grid-cols-2">
        <AppCard
          href="/quote-to-cash"
          title="Quote-to-Cash"
          description="Account, configurable catalog, pricing with explainable price traces, contract redlining, click-to-sign, assets, and amendments. Includes a tool-calling assistant and a live API call panel."
          tags={["Next.js", "Pricing engine", "Rules engine", "Redlines", "REST", "AI SDK"]}
        />
        <AppCard
          href="/family-tree"
          title="Family Tree Builder"
          description="Interactive pan and zoom tree with couples, remarriage, half-siblings and adoption. GEDCOM and JSON import and export."
          tags={["Client-only", "IndexedDB", "GEDCOM 5.5.1", "SVG layout"]}
          privacyNote="Your data stays in your browser. Nothing you enter is sent to a server."
        />
      </section>
    </main>
  );
}
