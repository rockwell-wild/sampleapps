import "server-only";
import { ApiError } from "@/lib/api/errors";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { getRecord, listRecords } from "@/lib/data/records";
import {
  DEFAULT_ACCESS,
  describePermission,
  effectivePermissions,
  profileById,
  type AccessState,
  type PermissionSet,
} from "./model";
import { RULES } from "./rules";

export const ACCESS_ID = "access";
export type StoredAccess = AccessState & { id: string; createdAt: string };
export type StoredPermset = PermissionSet & { createdAt: string };

export interface Loaded {
  state: AccessState;
  sets: StoredPermset[];
  permissions: Set<string>;
}

/** Reads who this session is currently running as. A session that never chose is a System Administrator. */
export async function loadAccess(ctx: HandlerCtx): Promise<Loaded> {
  const stored = await getRecord<StoredAccess>(ctx, "access", ACCESS_ID);
  const sets = await listRecords<StoredPermset>(ctx, "permset");
  const state: AccessState = stored
    ? { profile: stored.profile, sets: stored.sets.filter((id) => sets.some((s) => s.id === id)) }
    : DEFAULT_ACCESS;
  return { state, sets, permissions: effectivePermissions(state, sets) };
}

function refusal(l: Loaded, permission: string): ApiError {
  const who = profileById(l.state.profile)?.label ?? "This profile";
  return new ApiError(
    403,
    "forbidden",
    `${who} is not allowed to ${describePermission(permission)}. Change it with Run as, or add a permission set.`,
    { permission, profile: l.state.profile },
  );
}

/** Throws a 403 unless the current profile and permission sets include `permission`. */
export async function need(ctx: HandlerCtx, permission: string): Promise<void> {
  const l = await loadAccess(ctx);
  if (!l.permissions.has(permission)) throw refusal(l, permission);
}

export async function can(ctx: HandlerCtx, permission: string): Promise<boolean> {
  return (await loadAccess(ctx)).permissions.has(permission);
}

/** The check every endpoint goes through, from the route adapter and from the assistant's in-process calls. */
export async function authorize(ctx: HandlerCtx, endpointName: string): Promise<void> {
  const rule = RULES[endpointName];
  if (rule === null || rule === "dynamic") return;
  // An endpoint nobody mapped is treated as setup, so it can never be opened up by accident.
  await need(ctx, rule ?? "setup:manage");
}
