"use client";

import { useCallback, useEffect, useState } from "react";
import type { Account } from "@/lib/accounts/schema";
import { apiFetch } from "@/lib/api/client";
import { pickCurrent } from "@/lib/q2c/current-account";

async function fetchLatest(): Promise<Account | null> {
  const { data } = await apiFetch<{ data: Account[] }>("/api/v1/accounts");
  return pickCurrent(data);
}

/** Loads the session's most recent account (never creates one). */
export function useCurrentAccount() {
  const [account, setAccount] = useState<Account | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchLatest()
      .then((a) => !cancelled && setAccount(a))
      .catch(
        (e) => !cancelled && setError(e instanceof Error ? e.message : "Failed to load account"),
      )
      .finally(() => !cancelled && setLoading(false));
    return () => {
      cancelled = true;
    };
  }, []);

  const reload = useCallback(async () => {
    try {
      setAccount(await fetchLatest());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load account");
    }
  }, []);

  return { account, loading, error, reload };
}
