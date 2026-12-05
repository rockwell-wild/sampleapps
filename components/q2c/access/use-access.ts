"use client";

import { useCallback, useEffect } from "react";
import { create } from "zustand";
import { apiFetch } from "@/lib/api/client";
import {
  describePermission,
  type DemoUser,
  type PermissionSet,
  type Profile,
} from "@/lib/access/model";

export const ACCESS_CHANGED = "q2c:access-changed";
export const notifyAccessChanged = () => window.dispatchEvent(new Event(ACCESS_CHANGED));

export interface AccessView {
  profile: string;
  /** The person being run as. */
  user: string;
  users: DemoUser[];
  sets: string[];
  permissions: string[];
  profiles: Profile[];
  permissionSets: PermissionSet[];
}

// One copy for the whole page, so the shell and every button share a single request.
const useStore = create<{ access: AccessView | null }>(() => ({ access: null }));
let inflight: Promise<void> | null = null;
function load(): Promise<void> {
  inflight ??= apiFetch<AccessView>("/api/v1/access")
    .then((access) => useStore.setState({ access }))
    .catch(() => undefined)
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/**
 * Who this session runs as and what that allows. `can` answers true until the answer is known, so the
 * interface does not flash disabled; the API is what actually enforces it. `why` is the tooltip for a
 * button the profile may not use, or undefined when it may.
 */
export function useAccess() {
  const access = useStore((s) => s.access);
  useEffect(() => {
    if (!useStore.getState().access) void load();
    const on = () => void load();
    window.addEventListener(ACCESS_CHANGED, on);
    return () => window.removeEventListener(ACCESS_CHANGED, on);
  }, []);
  const can = useCallback(
    (permission: string) => (access ? access.permissions.includes(permission) : true),
    [access],
  );
  const why = useCallback(
    (permission: string): string | undefined => {
      if (!access || access.permissions.includes(permission)) return undefined;
      const who = access.profiles.find((p) => p.id === access.profile)?.label ?? "This profile";
      return `${who} is not allowed to ${describePermission(permission)}.`;
    },
    [access],
  );
  /** Editing needs the permission and, for someone else's record, the "edit all" permission. */
  const whyNotEdit = useCallback(
    (kind: "account" | "order" | "contract", ownerId: string | undefined): string | undefined => {
      const base = why(`${kind}:edit`);
      if (base || !access || !ownerId || ownerId === access.user) return base;
      if (access.permissions.includes("records:edit_all")) return undefined;
      const owner = access.users.find((u) => u.id === ownerId)?.name ?? "someone else";
      return `This ${kind} belongs to ${owner}. Only the owner or a manager can change it.`;
    },
    [access, why],
  );
  return { access, can, why, whyNotEdit, reload: load };
}
