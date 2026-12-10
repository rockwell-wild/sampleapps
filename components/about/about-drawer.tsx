"use client";

import Link from "next/link";
import { useState } from "react";
import { Info } from "lucide-react";
import { ArchitectureDiagram } from "@/components/about/architecture-diagram";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { ABOUT, type AppId } from "@/lib/about/content";

/** Side drawer (native modal dialog) describing how an app is built, its stack and what is simplified. */
export function AboutDrawer({
  app,
  iconOnlyOnPhone = false,
}: {
  app: AppId;
  iconOnlyOnPhone?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const c = ABOUT[app];
  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        data-testid={`about-${app}`}
      >
        <Info aria-hidden className="size-4" />{" "}
        <span className={iconOnlyOnPhone ? "max-sm:sr-only" : undefined}>About this app</span>
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={`About ${c.title}`}
        className="m-0 ml-auto h-dvh max-h-none w-[min(96vw,40rem)] rounded-none border-y-0 border-r-0"
        panelClassName="max-h-dvh h-dvh"
      >
        <section aria-labelledby={`about-${app}-why`} className="flex flex-col gap-2">
          <h3 id={`about-${app}-why`} className="text-base font-semibold">
            Why this exists
          </h3>
          <p className="text-sm">{c.purpose}</p>
        </section>
        <p className="text-sm">{c.summary}</p>
        {c.links?.length ? (
          <ul className="flex flex-col gap-1 text-sm">
            {c.links.map((l) => (
              <li key={l.href}>
                <Link href={l.href} className="text-link underline" onClick={() => setOpen(false)}>
                  {l.label}
                </Link>
              </li>
            ))}
          </ul>
        ) : null}
        <section aria-labelledby={`about-${app}-arch`} className="flex flex-col gap-2">
          <h3 id={`about-${app}-arch`} className="text-base font-semibold">
            Architecture
          </h3>
          <ArchitectureDiagram diagram={c.diagram} />
        </section>
        <section aria-labelledby={`about-${app}-stack`} className="flex flex-col gap-2">
          <h3 id={`about-${app}-stack`} className="text-base font-semibold">
            Stack and why
          </h3>
          <ul className="flex flex-col gap-2 text-sm">
            {c.stack.map((s) => (
              <li key={s.name}>
                <span className="font-medium">{s.name}.</span>{" "}
                <span className="text-muted-foreground">{s.why}</span>
              </li>
            ))}
          </ul>
        </section>
        <section aria-labelledby={`about-${app}-simp`} className="flex flex-col gap-2">
          <h3 id={`about-${app}-simp`} className="text-base font-semibold">
            What is simplified
          </h3>
          <ul className="list-disc pl-5 text-sm">
            {c.simplifications.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>
        <div className="flex justify-end">
          <Button type="button" onClick={() => setOpen(false)}>
            Close
          </Button>
        </div>
      </Dialog>
    </>
  );
}
