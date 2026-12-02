import Link from "next/link";

export const metadata = { title: "Family Tree Builder" };

export default function Page() {
  return (
    <main id="main" className="mx-auto w-full max-w-5xl px-6 py-16">
      <h1 className="text-3xl font-bold">Family Tree Builder</h1>
      <p className="mt-4 text-muted-foreground">This app lands in a later milestone.</p>
      <p className="mt-6">
        <Link className="text-link underline underline-offset-4" href="/">
          Back to all sample apps
        </Link>
      </p>
    </main>
  );
}
