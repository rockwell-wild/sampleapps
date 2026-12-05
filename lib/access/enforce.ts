import "server-only";
import { ApiError } from "@/lib/api/errors";
import type { HandlerCtx } from "@/lib/api/endpoint";
import { getRecord, listRecords, type Kind } from "@/lib/data/records";
import {
  DEFAULT_ACCESS,
  defaultUserFor,
  isOwnedKind,
  userById,
  userName,
  describePermission,
  effectivePermissions,
  profileById,
  type AccessState,
  type PermissionSet,
} from "./model";
import { RULES } from "./rules";

export const ACCESS_ID = "access";
/** Run as belongs to a device, so two devices on one workspace can be different people. */
export const accessIdFor = (ctx: { did?: string }) => (ctx.did ? `access_${ctx.did}` : ACCESS_ID);
export type StoredAccess = AccessState & { id: string; createdAt: string };
export type StoredPermset = PermissionSet & { createdAt: string };

export interface Loaded {
  state: AccessState;
  sets: StoredPermset[];
  permissions: Set<string>;
}

/** Reads who this session is currently running as. A session that never chose is a System Administrator. */
export async function loadAccess(ctx: HandlerCtx): Promise<Loaded> {
  const stored = await getRecord<StoredAccess>(ctx, "access", accessIdFor(ctx));
  const sets = await listRecords<StoredPermset>(ctx, "permset");
  const state: AccessState = stored
    ? {
        profile: stored.profile,
        // Sessions saved before there were people fall back to the profile's own person.
        user:
          userById(stored.user)?.id ?? defaultUserFor(stored.profile)?.id ?? DEFAULT_ACCESS.user,
        sets: stored.sets.filter((id) => sets.some((s) => s.id === id)),
      }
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
  const l = await loadAccess(ctx);
  ctx.userId = l.state.user;
  // An endpoint nobody mapped is treated as setup, so it can never be opened up by accident.
  const permission = rule ?? "setup:manage";
  if (!l.permissions.has(permission)) throw refusal(l, permission);
  await checkOwnership(ctx, l, permission);
}

/**
 * Editing or deleting someone else's account, order or contract needs "edit all" (managers and admins).
 * Records with no owner, such as ones made before owners existed, stay open to everyone.
 */
async function checkOwnership(ctx: HandlerCtx, l: Loaded, permission: string): Promise<void> {
  const [resource, action] = permission.split(":");
  if (!resource || (action !== "edit" && action !== "delete") || !isOwnedKind(resource)) return;
  const id = ctx.params.id;
  if (!id || l.permissions.has("records:edit_all")) return;
  const rec = await getRecord<{ ownerId?: string }>(ctx, resource as Kind, id);
  if (rec?.ownerId && rec.ownerId !== l.state.user)
    throw new ApiError(
      403,
      "forbidden",
      `This ${resource} belongs to ${userName(rec.ownerId)}. ${userName(l.state.user)} can read it, but only the owner or a manager can change it.`,
      { permission: "records:edit_all", owner: rec.ownerId },
    );
}

/** The name reports use for "my records". */
export async function actingUserName(ctx: HandlerCtx): Promise<string> {
  return userName((await loadAccess(ctx)).state.user);
}
