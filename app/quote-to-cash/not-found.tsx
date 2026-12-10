import Link from "next/link";

export const metadata = { title: "Not found" };

/** Unknown Quote-to-Cash paths and products: a 404 inside the app shell, with a way back. */
export default function NotFound() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-2 text-muted-foreground">
        There is nothing at this address. Records live in your own session, so a link from someone
        else&apos;s session opens nothing here.
      </p>
      <p className="mt-4 flex flex-wrap gap-4">
        <Link className="text-link underline" href="/quote-to-cash">
          Overview
        </Link>
        <Link className="text-link underline" href="/quote-to-cash/catalog">
          Catalog
        </Link>
      </p>
    </>
  );
}
