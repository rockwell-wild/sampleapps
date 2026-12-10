import "server-only";
import { tool } from "ai";
import { z } from "zod";
import { createObject, createObjectRecord, getObject } from "@/lib/api/endpoints/objects";
import {
  FIELD_TYPES,
  apiNameFrom,
  fieldIdFrom,
  type ObjectDef,
  type ObjectRecord,
} from "@/lib/objects/types";
import { safeText } from "../summarize";
import { type Kit } from "./kit";

/** Custom objects and their records. */
export function objectsTools(k: Kit) {
  const { ok, guarded, step } = k;
  return {
    create_custom_object: tool({
      description:
        "Create a custom object (like a table the visitor defines) with typed fields. It gets a list page, a sidebar tab, a REST API and becomes a report type. Picklist fields need options.",
      inputSchema: z.strictObject({
        label: z.string().trim().min(1).max(40),
        plural: z.string().trim().min(1).max(40).optional(),
        description: z.string().trim().max(300).optional(),
        fields: z
          .array(
            z.strictObject({
              label: z.string().trim().min(1).max(40),
              type: z.enum(FIELD_TYPES),
              options: z.array(z.string().trim().min(1).max(40)).max(20).optional(),
              required: z.boolean().optional(),
            }),
          )
          .max(10),
      }),
      execute: guarded(
        async (i: {
          label: string;
          plural?: string;
          description?: string;
          fields: {
            label: string;
            type: (typeof FIELD_TYPES)[number];
            options?: string[];
            required?: boolean;
          }[];
        }) => {
          const ids: string[] = [];
          const fields = i.fields.map((f) => {
            const fid = fieldIdFrom(f.label, ids);
            ids.push(fid);
            return {
              id: fid,
              label: f.label,
              type: f.type,
              required: f.required ?? false,
              ...(f.options ? { options: f.options } : {}),
            };
          });
          const r = await step<ObjectDef>(createObject, {
            api: apiNameFrom(i.label),
            label: i.label,
            plural: i.plural ?? `${i.label}s`.slice(0, 40),
            description: i.description ?? "",
            fields,
          });
          if (r.failed) return r.failed;
          const def = r.body;
          return ok(
            {
              objectId: def.id,
              api: def.api,
              fields: def.fields.map((f) => ({
                id: f.id,
                label: safeText(f.label, 40),
                type: f.type,
              })),
            },
            {
              kind: "object",
              id: def.id,
              title: safeText(def.plural, 40),
              subtitle: "Custom object created",
              facts: def.fields.map((f) => `${safeText(f.label, 40)} (${f.type})`).slice(0, 6),
              href: `/quote-to-cash/objects/${def.api}`,
            },
            201,
          );
        },
      ),
    }),

    add_object_record: tool({
      description:
        "Add a record to a custom object, by its id or API name. values maps field ids to values (dates as YYYY-MM-DD, currency and number as numbers).",
      inputSchema: z.strictObject({
        object: z.string().regex(/^(?:obj_[a-z0-9]{8}|[a-z][a-z0-9_]{0,29})$/),
        name: z.string().trim().min(1).max(80),
        values: z.record(
          z.string().max(40),
          z.union([z.string().max(300), z.number(), z.boolean(), z.null()]),
        ),
      }),
      execute: guarded(
        async (i: {
          object: string;
          name: string;
          values: Record<string, string | number | boolean | null>;
        }) => {
          const def = await step<ObjectDef>(getObject, undefined, { id: i.object });
          if (def.failed) return def.failed;
          const r = await step<ObjectRecord>(
            createObjectRecord,
            { name: i.name, values: i.values },
            { id: def.body.id },
          );
          if (r.failed) return r.failed;
          return ok(
            { recordId: r.body.id, object: def.body.api },
            {
              kind: "object",
              id: r.body.id,
              title: safeText(r.body.name, 80),
              subtitle: def.body.label,
              href: `/quote-to-cash/objects/${def.body.api}/${r.body.id}`,
            },
            201,
          );
        },
      ),
    }),
  };
}
