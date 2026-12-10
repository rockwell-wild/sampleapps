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
  const l = await loadAccess(ctx);
  // Every handler knows who is acting, open and dynamic ones included (notes, the Run as switch), so
  // whatever they create is owned and attributed.
  ctx.userId = l.state.user;
  if (rule === null || rule === "dynamic") return;
  // An endpoint nobody mapped is treated as setup, so it can never be opened up by accident.
  const permission = rule ?? "setup:manage";
  if (!l.permissions.has(permission)) throw refusal(l, permission);
  await checkOwnership(ctx, l, permission);
  const parent = PARENT_CONTRACT[endpointName];
  if (parent) {
    const id = await parent(ctx);
    const c = id ? await getRecord<OwnedContract>(ctx, "contract", id) : null;
    if (c) await assertMayChange(ctx, l, "contract", c);
  }
}

type OwnedContract = { ownerId?: string; kind?: string; parentContractId?: string | null };

/**
 * Endpoints that create or change a record derived from a contract (an amendment changes the
 * parent's asset ledger when signed). Their own permission is on the child kind, so the parent
 * contract's owner is checked here as well: changing it needs its owner or "edit all".
 */
const PARENT_CONTRACT: Record<string, (ctx: HandlerCtx) => Promise<string | undefined>> = {
  // A renewal is a new order on the contract's deal: renewing someone else's contract would lock
  // them out of their own renewal.
  "contracts.renew": async (ctx) => ctx.params.id,
  "amendments.create": async (ctx) => ctx.params.id,
  "amendments.patch": async (ctx) => amendmentParent(ctx),
  "amendments.createContract": async (ctx) => amendmentParent(ctx),
};

async function amendmentParent(ctx: HandlerCtx): Promise<string | undefined> {
  const id = ctx.params.id;
  if (!id) return undefined;
  return (await getRecord<{ parentContractId?: string }>(ctx, "amendment", id))?.parentContractId;
}

/**
 * An amendment contract belongs to whoever owns the contract it amends, whoever created it.
 * Amendment contracts stored before owners were copied over carry their creator as owner.
 */
async function effectiveOwner(
  ctx: HandlerCtx,
  kind: string,
  rec: OwnedContract,
): Promise<string | undefined> {
  if (kind === "contract" && rec.kind === "amendment" && rec.parentContractId) {
    const parent = await getRecord<OwnedContract>(ctx, "contract", rec.parentContractId);
    if (parent) return parent.ownerId;
  }
  return rec.ownerId;
}

async function assertMayChange(
  ctx: HandlerCtx,
  l: Loaded,
  kind: string,
  rec: OwnedContract,
): Promise<void> {
  if (l.permissions.has("records:edit_all")) return;
  const owner = await effectiveOwner(ctx, kind, rec);
  if (owner && owner !== l.state.user)
    throw new ApiError(
      403,
      "forbidden",
      `This ${kind} belongs to ${userName(owner)}. ${userName(l.state.user)} can read it, but only the owner or a manager can change it.`,
      { permission: "records:edit_all", owner },
    );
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
  const rec = await getRecord<OwnedContract>(ctx, resource as Kind, id);
  if (rec) await assertMayChange(ctx, l, resource, rec);
}

/**
 * For a handler whose parent record is only known from the request body or the handler's own logic:
 * changing `rec` (or creating something from it) needs its owner or "edit all".
 */
export async function assertOwner(
  ctx: HandlerCtx,
  kind: "account" | "order" | "contract",
  rec: OwnedContract,
): Promise<void> {
  const l = await loadAccess(ctx);
  ctx.userId ??= l.state.user;
  await assertMayChange(ctx, l, kind, rec);
}

/** The name reports use for "my records". */
export async function actingUserName(ctx: HandlerCtx): Promise<string> {
  return userName((await loadAccess(ctx)).state.user);
}
