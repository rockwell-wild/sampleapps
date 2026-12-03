"use client";

import { useEffect, useState } from "react";
import type { Account } from "@/lib/accounts/schema";
import { apiFetch } from "@/lib/api/client";

/** Account id to name, for list columns. Empty until loaded; a missing account shows as its id elsewhere. */
export function useAccountNames(): Record<string, string> {
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    let off = false;
    apiFetch<{ data: Account[] }>("/api/v1/accounts")
      .then((r) => !off && setNames(Object.fromEntries(r.data.map((a) => [a.id, a.name]))))
      .catch(() => undefined);
    return () => {
      off = true;
    };
  }, []);
  return names;
}
