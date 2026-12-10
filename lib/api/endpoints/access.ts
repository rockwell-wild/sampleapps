import "server-only";
import { z } from "zod";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { ok } from "@/lib/api/responses/kit";
import { accessView, permissionSetList, storedPermissionSet } from "@/lib/api/responses/setup";
import { accessIdFor, loadAccess, type StoredPermset } from "@/lib/access/enforce";
import {
  ALL_PERMISSIONS,
  MAX_ASSIGNED_SETS,
  MAX_PERMISSION_SETS,
  PERMSET_ID,
  PROFILES,
  DEFAULT_ACCESS,
  USERS,
  defaultUserFor,
  isPermission,
  userById,
} from "@/lib/access/model";
import { deleteRecord, getRecord, newId, putRecord, expectRev, revField } from "@/lib/data/records";

const now = () => new Date().toISOString();

async function view(ctx: Parameters<typeof loadAccess>[0]) {
  const l = await loadAccess(ctx);
  return {
    profile: l.state.profile,
    user: l.state.user,
    users: USERS,
    sets: l.state.sets,
    permissions: [...l.permissions].sort(),
    profiles: PROFILES,
    permissionSets: l.sets.map(({ id, name, description, permissions }) => ({
      id,
      name,
      description,
      permissions,
    })),
  };
}

/** GET /api/v1/access: who this session runs as, what that allows, and the profiles and sets to choose from. */
export const getAccess = defineEndpoint({
  name: "access.get",
  method: "GET",
  path: "/api/v1/access",
  output: accessView,
  async run(ctx) {
    return json(await view(ctx));
  },
});

/**
 * PUT /api/v1/access: Run as. Open to every profile on purpose: the visitor owns this demo and needs
 * a way back to administrator. The permission checks that follow are real (they are enforced on every
 * endpoint, the assistant included), but this switch is a simulation, not a security boundary.
 */
export const putAccess = defineEndpoint({
  name: "access.put",
  method: "PUT",
  path: "/api/v1/access",
  output: accessView,
  input: z.strictObject({
    /** Either one: a person implies their profile, and a profile alone means that profile's person. */
    profile: z.string().max(20).optional(),
    user: z.string().max(20).optional(),
    sets: z.array(z.string().regex(PERMSET_ID)).max(MAX_ASSIGNED_SETS).default([]),
  }),
  async run(ctx, input) {
    const person = input.user ? userById(input.user) : undefined;
    if (input.user && !person) throw new ApiError(422, "validation_failed", "Unknown user");
    const profile = person?.profile ?? input.profile;
    if (!profile || !PROFILES.some((p) => p.id === profile))
      throw new ApiError(422, "validation_failed", "Unknown profile");
    if (person && input.profile && input.profile !== person.profile)
      throw new ApiError(422, "validation_failed", `${person.name} is a ${person.profile}`);
    const user = person ?? defaultUserFor(profile)!;
    const known = new Set((await loadAccess(ctx)).sets.map((s) => s.id));
    const sets = [...new Set(input.sets)].filter((id) => known.has(id));
    if (user.id === DEFAULT_ACCESS.user && sets.length === 0)
      await deleteRecord(ctx, "access", accessIdFor(ctx));
    else
      await putRecord(
        ctx,
        "access",
        { id: accessIdFor(ctx), createdAt: now(), profile, user: user.id, sets },
        false,
      );
    return json(await view(ctx));
  },
});

const body = {
  name: z.string().trim().min(1).max(40),
  description: z.string().trim().max(200),
  permissions: z
    .array(z.string().refine(isPermission, "Unknown permission"))
    .max(ALL_PERMISSIONS.length),
};

export const listPermsets = defineEndpoint({
  name: "access.permsets.list",
  method: "GET",
  path: "/api/v1/access/permission-sets",
  output: permissionSetList,
  async run(ctx) {
    return json({ data: (await view(ctx)).permissionSets });
  },
});

export const createPermset = defineEndpoint({
  name: "access.permsets.create",
  method: "POST",
  path: "/api/v1/access/permission-sets",
  output: storedPermissionSet,
  input: z.strictObject({ ...body, description: body.description.default("") }),
  async run(ctx, input) {
    const l = await loadAccess(ctx);
    if (l.sets.length >= MAX_PERMISSION_SETS)
      throw new ApiError(409, "limit_reached", `At most ${MAX_PERMISSION_SETS} permission sets`);
    if (l.sets.some((s) => s.name.toLowerCase() === input.name.toLowerCase()))
      throw new ApiError(409, "conflict", `A permission set named "${input.name}" exists`);
    const set: StoredPermset = {
      id: newId("ps"),
      name: input.name,
      description: input.description,
      permissions: [...new Set(input.permissions)],
      createdAt: now(),
    };
    await putRecord(ctx, "permset", set, true);
    return json(set, 201);
  },
});

export const patchPermset = defineEndpoint({
  name: "access.permsets.patch",
  method: "PATCH",
  path: "/api/v1/access/permission-sets/:id",
  output: storedPermissionSet,
  input: z.strictObject({
    name: body.name.optional(),
    description: body.description.optional(),
    permissions: body.permissions.optional(),
    rev: revField,
  }),
  async run(ctx, { rev, ...input }) {
    const cur = await getRecord<StoredPermset>(ctx, "permset", ctx.params.id!);
    if (!cur) throw notFound("Permission set");
    if (Object.keys(input).length === 0)
      throw new ApiError(422, "validation_failed", "Nothing to change");
    expectRev(ctx, "permset", cur, rev);
    const next: StoredPermset = {
      ...cur,
      name: input.name ?? cur.name,
      description: input.description ?? cur.description,
      permissions: input.permissions ? [...new Set(input.permissions)] : cur.permissions,
    };
    await putRecord(ctx, "permset", next, false);
    return json(next);
  },
});

export const deletePermset = defineEndpoint({
  name: "access.permsets.delete",
  method: "DELETE",
  path: "/api/v1/access/permission-sets/:id",
  output: ok,
  async run(ctx) {
    if (!(await getRecord(ctx, "permset", ctx.params.id!))) throw notFound("Permission set");
    await deleteRecord(ctx, "permset", ctx.params.id!);
    return json({ ok: true });
  },
});
