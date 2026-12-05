import Link from "next/link";
import { Boxes, ListTree, ShieldCheck, Workflow } from "lucide-react";
import { Breadcrumbs } from "@/components/q2c/breadcrumbs";

const TILES = [
  {
    href: "/quote-to-cash/admin/objects",
    icon: Boxes,
    title: "Object Manager",
    body: "Create your own objects with typed fields, picklists and lookups. Each one gets a list, record pages, an API and a sidebar tab.",
  },
  {
    href: "/quote-to-cash/admin/navigation",
    icon: ListTree,
    title: "Navigation",
    body: "Reorder the sidebar by dragging, hide what you do not use and rename items.",
  },
  {
    href: "/quote-to-cash/admin/workflows",
    icon: Workflow,
    title: "Workflows",
    body: "Build automations by dragging a trigger, conditions and actions onto a canvas. They run on your records, contracts and obligations.",
  },
  {
    href: "/quote-to-cash/admin/access",
    icon: ShieldCheck,
    title: "Profiles and permission sets",
    body: "See what each profile can do, bundle extra permissions into permission sets, and use Run as in the top bar to check it as that user. Enforced on every API call, the assistant included.",
  },
] as const;

/** The admin side: how this org's app is configured, as opposed to how it is used day to day. */
export function AdminHome() {
  return (
    <>
      <Breadcrumbs items={[{ label: "Quote-to-Cash" }, { label: "Admin" }]} />
      <h1 className="text-2xl font-semibold tracking-tight">Admin</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        Configure the app without code: what it stores, how it is laid out and what happens
        automatically. Changes apply to your demo session only.
      </p>
      <ul className="mt-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {TILES.map((t) => (
          <li key={t.href} className="rounded-2xl border border-border bg-card p-5">
            <t.icon aria-hidden className="size-5 text-muted-foreground" />
            <h2 className="mt-3 text-lg font-semibold">
              <Link href={t.href} className="text-link underline">
                {t.title}
              </Link>
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">{t.body}</p>
          </li>
        ))}
      </ul>
    </>
  );
}
