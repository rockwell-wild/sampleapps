"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetchAll } from "@/lib/api/client";
import { isClosed, type ObligationItem } from "@/lib/obligations/types";

/** One line on the Overview: how many obligations are open, late or due soon. Hidden when there are none. */
export function ObligationsGlance() {
  const [items, setItems] = useState<ObligationItem[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiFetchAll<ObligationItem>("/api/v1/obligations")
      .then((r) => !cancelled && setItems(r.data))
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, []);
  // While loading, hold the line's space (two lines on phones) so the page does not shift when it fills in.
  if (items === null) return <p aria-hidden className="mt-4 min-h-10 sm:min-h-5" />;
  const live = items.filter((o) => !isClosed(o.status));
  if (live.length === 0) return null;
  const late = live.filter((o) => o.overdue).length;
  const soon = live.filter((o) => o.daysToDue !== null && o.daysToDue >= 0 && o.daysToDue <= 7);
  return (
    <p className="mt-4 min-h-10 text-sm sm:min-h-5" data-testid="obligations-glance">
      <Link href="/quote-to-cash/obligations" className="font-medium text-link underline">
        Obligations
      </Link>
      : {live.length} open
      {late ? (
        <>
          , <strong className="text-danger">{late} overdue</strong>
        </>
      ) : null}
      {soon.length ? `, ${soon.length} due within 7 days` : ""}
    </p>
  );
}
