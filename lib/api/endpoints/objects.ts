import "server-only";
import { z } from "zod";
import type { Account } from "@/lib/accounts/schema";
import { ApiError, notFound } from "@/lib/api/errors";
import { defineEndpoint, json, type HandlerCtx } from "@/lib/api/endpoint";
import { ok } from "@/lib/api/responses/kit";
import {
  objectDef,
  objectDeleted,
  objectList,
  objectRecord,
  objectRecordPage,
} from "@/lib/api/responses/records";
import { fireRecordEvent } from "@/lib/obligations/engine";
import type { Flow } from "@/lib/obligations/flows";
import {
  deleteRecord,
  getRecord,
  listRecords,
  newId,
  putRecord,
  expectRev,
  revField,
} from "@/lib/data/records";
import {
  API_NAME,
  FIELD_ID,
  FIELD_TYPES,
  MAX_FIELDS,
  MAX_OBJECTS,
  MAX_OPTIONS,
  MAX_RECORDS_PER_OBJECT,
  RESERVED_API_NAMES,
  validateValues,
  type FieldDef,
  type ObjectDef,
  type ObjectRecord,
} from "@/lib/objects/types";
import { paginate, pageParams } from "@/lib/data/page";

const now = () => new Date().toISOString();

const fieldSchema = z.strictObject({
  id: z.string().regex(FIELD_ID),
  label: z.string().trim().min(1).max(40),
  type: z.enum(FIELD_TYPES),
  required: z.boolean(),
  options: z.array(z.string().trim().min(1).max(40)).max(MAX_OPTIONS).optional(),
});

/** Picklists need values; nothing else may carry them. Field ids are unique. */
function checkFields(fields: FieldDef[]): FieldDef[] {
  const ids = new Set<string>();
  for (const f of fields) {
    if (ids.has(f.id)) throw new ApiError(422, "validation_failed", `Duplicate field "${f.id}"`);
    ids.add(f.id);
    if (f.type === "picklist") {
      const opts = [...new Set(f.options ?? [])];
      if (opts.length < 1)
        throw new ApiError(422, "validation_failed", `Add at least one value to "${f.label}"`);
      f.options = opts;
    } else delete f.options;
  }
  return fields;
}

const common = {
  label: z.string().trim().min(1).max(40),
  plural: z.string().trim().min(1).max(40),
  description: z.string().trim().max(300),
};

async function loadObject(ctx: HandlerCtx, id: string): Promise<ObjectDef> {
  const o = await getRecord<ObjectDef>(ctx, "objdef", id);
  if (!o) throw notFound("Object");
  return o;
}

export const listObjects = defineEndpoint({
  name: "objects.list",
  method: "GET",
  path: "/api/v1/objects",
  output: objectList,
  async run(ctx) {
    const [defs, recs] = await Promise.all([
      listRecords<ObjectDef>(ctx, "objdef"),
      listRecords<ObjectRecord>(ctx, "objrec"),
    ]);
    return json({
      data: defs.map((d) => ({
        ...d,
        recordCount: recs.filter((r) => r.objectId === d.id).length,
      })),
    });
  },
});

export const createObject = defineEndpoint({
  name: "objects.create",
  method: "POST",
  path: "/api/v1/objects",
  output: objectDef,
  input: z.strictObject({
    api: z.string().regex(API_NAME),
    ...common,
    fields: z.array(fieldSchema).max(MAX_FIELDS).default([]),
  }),
  async run(ctx, input) {
    const existing = await listRecords<ObjectDef>(ctx, "objdef");
    if (existing.length >= MAX_OBJECTS)
      throw new ApiError(409, "limit_reached", `At most ${MAX_OBJECTS} custom objects`);
    if (RESERVED_API_NAMES.includes(input.api))
      throw new ApiError(
        422,
        "validation_failed",
        `"${input.api}" is used by the app. Pick another name.`,
      );
    if (existing.some((o) => o.api === input.api))
      throw new ApiError(409, "conflict", `An object named "${input.api}" already exists`);
    const t = now();
    const def: ObjectDef = {
      id: newId("obj"),
      api: input.api,
      label: input.label,
      plural: input.plural,
      description: input.description,
      fields: checkFields(input.fields),
      createdAt: t,
      updatedAt: t,
    };
    await putRecord(ctx, "objdef", def, true);
    return json(def, 201);
  },
});

export const getObject = defineEndpoint({
  name: "objects.get",
  method: "GET",
  path: "/api/v1/objects/:id",
  output: objectDef,
  async run(ctx) {
    // Reachable by id or by API name, so pages can use the readable URL.
    const id = ctx.params.id!;
    const defs = await listRecords<ObjectDef>(ctx, "objdef");
    const def = defs.find((d) => d.id === id || d.api === id);
    if (!def) throw notFound("Object");
    return json(def);
  },
});

/** The values that belong to one of `fields`. */
function currentValues(
  fields: ObjectDef["fields"],
  values: ObjectRecord["values"],
): ObjectRecord["values"] {
  const ids = new Set(fields.map((f) => f.id));
  return Object.fromEntries(Object.entries(values).filter(([k]) => ids.has(k)));
}

export const patchObject = defineEndpoint({
  name: "objects.patch",
  method: "PATCH",
  path: "/api/v1/objects/:id",
  output: objectDef,
  input: z.strictObject({
    label: common.label.optional(),
    plural: common.plural.optional(),
    description: common.description.optional(),
    fields: z.array(fieldSchema).max(MAX_FIELDS).optional(),
    rev: revField,
  }),
  async run(ctx, { rev, ...input }) {
    const def = await loadObject(ctx, ctx.params.id!);
    if (Object.keys(input).length === 0)
      throw new ApiError(422, "validation_failed", "Nothing to change");
    expectRev(ctx, "objdef", def, rev);
    let fields = def.fields;
    if (input.fields) {
      fields = checkFields(input.fields);
      // A field's type is fixed once it exists: records already hold values of that type.
      for (const old of def.fields) {
        const next = fields.find((f) => f.id === old.id);
        if (next && next.type !== old.type)
          throw new ApiError(
            422,
            "validation_failed",
            `The type of "${old.label}" cannot change. Add a new field instead.`,
          );
      }
    }
    const next: ObjectDef = {
      ...def,
      label: input.label ?? def.label,
      plural: input.plural ?? def.plural,
      description: input.description ?? def.description,
      fields,
      updatedAt: now(),
    };
    await putRecord(ctx, "objdef", next, false);
    // Values of a removed field go with it, so the object's records stay editable.
    const kept = new Set(fields.map((f) => f.id));
    if (def.fields.some((f) => !kept.has(f.id))) {
      const recs = (await listRecords<ObjectRecord>(ctx, "objrec")).filter(
        (r) => r.objectId === def.id && Object.keys(r.values).some((k) => !kept.has(k)),
      );
      for (const r of recs)
        await putRecord(ctx, "objrec", { ...r, values: currentValues(fields, r.values) }, false);
    }
    return json(next);
  },
});

export const deleteObject = defineEndpoint({
  name: "objects.delete",
  method: "DELETE",
  path: "/api/v1/objects/:id",
  output: objectDeleted,
  async run(ctx) {
    const def = await loadObject(ctx, ctx.params.id!);
    const recs = (await listRecords<ObjectRecord>(ctx, "objrec")).filter(
      (r) => r.objectId === def.id,
    );
    for (const r of recs) await deleteRecord(ctx, "objrec", r.id);
    // Workflows that were built on this object go with it.
    for (const f of await listRecords<Flow>(ctx, "flow"))
      if (f.objectId === def.id) await deleteRecord(ctx, "flow", f.id);
    await deleteRecord(ctx, "objdef", def.id);
    return json({ ok: true, recordsDeleted: recs.length });
  },
});

/* -------------------------------- records -------------------------------- */

const recordBody = z.strictObject({
  name: z.string().trim().min(1).max(120),
  values: z.record(z.string(), z.unknown()).default({}),
});

/** Looked-up accounts must exist in this session. */
async function checkLookups(ctx: HandlerCtx, def: ObjectDef, values: ObjectRecord["values"]) {
  for (const f of def.fields) {
    const v = values[f.id];
    if (
      f.type === "lookup" &&
      typeof v === "string" &&
      !(await getRecord<Account>(ctx, "account", v))
    )
      throw new ApiError(422, "validation_failed", "Invalid values", {
        errors: { [f.id]: "Account not found" },
      });
  }
}

function invalid(errors: Record<string, string>): never {
  throw new ApiError(422, "validation_failed", "Invalid values", { errors });
}

export const listObjectRecords = defineEndpoint({
  name: "objects.records.list",
  method: "GET",
  path: "/api/v1/objects/:id/records",
  output: objectRecordPage,
  input: z.strictObject(pageParams),
  async run(ctx, input) {
    const defs = await listRecords<ObjectDef>(ctx, "objdef");
    const def = defs.find((d) => d.id === ctx.params.id || d.api === ctx.params.id);
    if (!def) throw notFound("Object");
    const recs = (await listRecords<ObjectRecord>(ctx, "objrec")).filter(
      (r) => r.objectId === def.id,
    );
    return json(paginate(recs, input));
  },
});

export const createObjectRecord = defineEndpoint({
  name: "objects.records.create",
  method: "POST",
  path: "/api/v1/objects/:id/records",
  output: objectRecord,
  input: recordBody,
  async run(ctx, input) {
    const def = await loadObject(ctx, ctx.params.id!);
    const mine = (await listRecords<ObjectRecord>(ctx, "objrec")).filter(
      (r) => r.objectId === def.id,
    );
    if (mine.length >= MAX_RECORDS_PER_OBJECT)
      throw new ApiError(
        409,
        "limit_reached",
        `At most ${MAX_RECORDS_PER_OBJECT} records per object`,
      );
    const { values, errors } = validateValues(def.fields, input.values);
    if (Object.keys(errors).length) invalid(errors);
    await checkLookups(ctx, def, values);
    const t = now();
    const rec: ObjectRecord = {
      id: newId("rec"),
      objectId: def.id,
      name: input.name,
      values,
      createdAt: t,
      updatedAt: t,
    };
    await putRecord(ctx, "objrec", rec, true);
    await fireRecordEvent(ctx, "record_created", rec, def);
    // Workflows may have changed it (set a field), so return what is stored now.
    return json((await getRecord<ObjectRecord>(ctx, "objrec", rec.id)) ?? rec, 201);
  },
});

export const getObjectRecord = defineEndpoint({
  name: "objects.records.get",
  method: "GET",
  path: "/api/v1/records/:id",
  output: objectRecord,
  async run(ctx) {
    const rec = await getRecord<ObjectRecord>(ctx, "objrec", ctx.params.id!);
    if (!rec) throw notFound("Record");
    return json(rec);
  },
});

export const patchObjectRecord = defineEndpoint({
  name: "objects.records.patch",
  method: "PATCH",
  path: "/api/v1/records/:id",
  output: objectRecord,
  input: z.strictObject({
    name: z.string().trim().min(1).max(120).optional(),
    values: z.record(z.string(), z.unknown()).optional(),
    rev: revField,
  }),
  async run(ctx, input) {
    const rec = await getRecord<ObjectRecord>(ctx, "objrec", ctx.params.id!);
    if (!rec) throw notFound("Record");
    if (input.name === undefined && input.values === undefined)
      throw new ApiError(422, "validation_failed", "Nothing to change");
    expectRev(ctx, "objrec", rec, input.rev);
    const def = await loadObject(ctx, rec.objectId);
    // Stored values of a field removed before removal cleaned them up are dropped, not rejected.
    const merged = { ...currentValues(def.fields, rec.values), ...(input.values ?? {}) };
    const { values, errors } = validateValues(def.fields, merged);
    if (Object.keys(errors).length) invalid(errors);
    await checkLookups(ctx, def, values);
    const next: ObjectRecord = {
      ...rec,
      name: input.name ?? rec.name,
      values,
      updatedAt: now(),
    };
    await putRecord(ctx, "objrec", next, false);
    if (JSON.stringify([next.name, next.values]) !== JSON.stringify([rec.name, rec.values]))
      await fireRecordEvent(ctx, "record_updated", next, def);
    return json((await getRecord<ObjectRecord>(ctx, "objrec", next.id)) ?? next);
  },
});

export const deleteObjectRecord = defineEndpoint({
  name: "objects.records.delete",
  method: "DELETE",
  path: "/api/v1/records/:id",
  output: ok,
  async run(ctx) {
    if (!(await getRecord<ObjectRecord>(ctx, "objrec", ctx.params.id!))) throw notFound("Record");
    await deleteRecord(ctx, "objrec", ctx.params.id!);
    return json({ ok: true });
  },
});
