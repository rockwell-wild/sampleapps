import Link from "next/link";

export const metadata = { title: "Not found" };

/** Unmatched URLs outside the apps. A Server Component: Next sends it with every page. */
export default function NotFound() {
  return (
    <main id="main" className="mx-auto w-full max-w-3xl px-6 py-16">
      <h1 className="text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-3 text-muted-foreground">There is nothing at this address.</p>
      <p className="mt-6 flex flex-wrap gap-4">
        <Link className="text-link underline" href="/">
          All sample apps
        </Link>
        <Link className="text-link underline" href="/tour">
          Guided tour
        </Link>
      </p>
    </main>
  );
}
