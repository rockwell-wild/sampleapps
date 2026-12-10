import "@/lib/zod-config";
import { z } from "zod";
import { CURRENCIES } from "@/lib/money";

/**
 * Response schemas for `/api/v1`. They are strict, as the request schemas are, so a field a handler
 * returns without documenting it fails the response check in tests (`checkOutput`) instead of reaching
 * clients undocumented. A schema registered here with `named` becomes a reusable component in
 * `public/openapi.json` (`#/components/schemas/<id>`); anything else is written inline.
 */
export interface SchemaMeta {
  id: string;
  description?: string;
}

/** Every named schema, in the order they were declared. Read by `buildOpenApi`. */
export const namedSchemas = new Map<z.ZodType, SchemaMeta>();

export function named<T extends z.ZodType>(id: string, schema: T, description?: string): T {
  if ([...namedSchemas.values()].some((m) => m.id === id))
    throw new Error(`Response schema ${id} is named twice`);
  namedSchemas.set(schema, description ? { id, description } : { id });
  return schema;
}

/** An ISO 8601 timestamp, or a `YYYY-MM-DD` day where the field says so. */
export const isoTime = z.string();
export const currency = z.enum(CURRENCIES);

/** A list endpoint's page: see `lib/data/page.ts`. */
export const page = <T extends z.ZodType>(item: T) =>
  z.strictObject({
    data: z.array(item),
    nextCursor: z
      .string()
      .nullable()
      .describe("Opaque position after the last record returned; `null` on the last page."),
  });

export const fieldChange = named(
  "FieldChange",
  z.strictObject({
    at: isoTime,
    field: z.string(),
    from: z.string().nullable(),
    to: z.string().nullable(),
    by: z.enum(["You", "Assistant", "Flow"]),
  }),
  "One field level change, as record history keeps it.",
);

export const ok = named("Ok", z.strictObject({ ok: z.literal(true) }), "The change was made.");
