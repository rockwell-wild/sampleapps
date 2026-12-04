"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api/client";
import { isClosed, type ObligationItem } from "@/lib/obligations/types";

/** One line on the Overview: how many obligations are open, late or due soon. Hidden until there are any. */
export function ObligationsGlance() {
  const [items, setItems] = useState<ObligationItem[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiFetch<{ data: ObligationItem[] }>("/api/v1/obligations")
      .then((r) => !cancelled && setItems(r.data))
      .catch(() => !cancelled && setItems([]));
    return () => {
      cancelled = true;
    };
  }, []);
  const live = (items ?? []).filter((o) => !isClosed(o.status));
  if (live.length === 0) return null;
  const late = live.filter((o) => o.overdue).length;
  const soon = live.filter((o) => o.daysToDue !== null && o.daysToDue >= 0 && o.daysToDue <= 7);
  return (
    <p className="mt-4 text-sm" data-testid="obligations-glance">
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
