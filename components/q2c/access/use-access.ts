"use client";

import { useCallback, useEffect, useState } from "react";
import { apiFetch } from "@/lib/api/client";
import type { PermissionSet, Profile } from "@/lib/access/model";

export const ACCESS_CHANGED = "q2c:access-changed";
export const notifyAccessChanged = () => window.dispatchEvent(new Event(ACCESS_CHANGED));

export interface AccessView {
  profile: string;
  sets: string[];
  permissions: string[];
  profiles: Profile[];
  permissionSets: PermissionSet[];
}

/**
 * Who this session runs as and what that allows. `can` answers true until the answer is known, so the
 * interface does not flash empty; the API is what actually enforces it.
 */
export function useAccess() {
  const [access, setAccess] = useState<AccessView | null>(null);
  const load = useCallback(
    () =>
      apiFetch<AccessView>("/api/v1/access")
        .then(setAccess)
        .catch(() => undefined),
    [],
  );
  useEffect(() => {
    void load();
    const on = () => void load();
    window.addEventListener(ACCESS_CHANGED, on);
    return () => window.removeEventListener(ACCESS_CHANGED, on);
  }, [load]);
  const can = useCallback(
    (permission: string) => (access ? access.permissions.includes(permission) : true),
    [access],
  );
  return { access, can, reload: load };
}
