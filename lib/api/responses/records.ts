import "@/lib/zod-config";
import { z } from "zod";
import { FIELD_TYPES } from "@/lib/objects/types";
import { ALL_EVENTS, OPS } from "@/lib/obligations/flows";
import { OBLIGATION_STATUSES, OBLIGATION_TYPES, OWNERS, PRIORITIES } from "@/lib/obligations/types";
import { priceAdjust, pricedLine } from "./commerce";
import { currency, isoTime, named, page } from "./kit";

/* Flows, custom objects, assets, the recycle bin, activity, related records and search. */

/** Set by the store on every write; records saved before it was have none. */
const storedRev = z.number().int().optional();

/* Flows */

const flowAction = named(
  "FlowAction",
  z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("create_obligation"),
      title: z.string(),
      obType: z.enum(OBLIGATION_TYPES),
      owner: z.enum(OWNERS),
      priority: z.enum(PRIORITIES),
      dueOffsetDays: z.number().int(),
      dueFrom: z.enum(["today", "term_end"]),
    }),
    z.strictObject({ type: z.literal("set_owner"), owner: z.enum(OWNERS) }),
    z.strictObject({ type: z.literal("set_priority"), priority: z.enum(PRIORITIES) }),
    z.strictObject({ type: z.literal("set_status"), status: z.enum(OBLIGATION_STATUSES) }),
    z.strictObject({
      type: z.literal("create_task"),
      title: z.string(),
      dueOffsetDays: z.number().int(),
    }),
    z.strictObject({ type: z.literal("set_field"), field: z.string(), value: z.string() }),
    z.strictObject({ type: z.literal("webhook"), url: z.string().nullable() }),
  ]),
);
export const flow = named(
  "Flow",
  z.strictObject({
    id: z.string(),
    name: z.string(),
    enabled: z.boolean(),
    event: z.enum(ALL_EVENTS),
    objectId: z.string().nullable().optional(),
    toStatus: z.enum(OBLIGATION_STATUSES).nullable(),
    conditions: z.array(z.strictObject({ field: z.string(), op: z.enum(OPS), value: z.string() })),
    actions: z.array(flowAction),
    createdAt: isoTime,
    updatedAt: isoTime,
    rev: storedRev,
  }),
);
export const flowList = z.strictObject({
  data: z.array(flow),
  log: z.array(
    named(
      "FlowRun",
      z.strictObject({
        id: z.string(),
        at: isoTime,
        flowId: z.string(),
        flowName: z.string(),
        event: z.enum(ALL_EVENTS),
        subject: z.string().describe('What it fired on, for example "OBL-0003".'),
        results: z.array(z.string()).describe("One line per action."),
      }),
      "One time a flow fired.",
    ),
  ),
});
export const flowsAdded = z.strictObject({
  added: z.number().int().describe("Starter flows added (those already present are skipped)."),
});

/* Custom objects */

const fieldValue = z.union([z.string(), z.number(), z.boolean(), z.null()]);
const objectFields = {
  id: z.string(),
  api: z.string().describe("The object's API name."),
  label: z.string(),
  plural: z.string(),
  description: z.string(),
  fields: z.array(
    named(
      "ObjectField",
      z.strictObject({
        id: z.string(),
        label: z.string(),
        type: z.enum(FIELD_TYPES),
        required: z.boolean(),
        options: z.array(z.string()).optional(),
      }),
    ),
  ),
  createdAt: isoTime,
  updatedAt: isoTime,
  rev: storedRev,
};
export const objectDef = named("CustomObject", z.strictObject(objectFields));
export const objectList = z.strictObject({
  data: z.array(z.strictObject({ ...objectFields, recordCount: z.number().int() })),
});
export const objectDeleted = z.strictObject({
  ok: z.literal(true),
  recordsDeleted: z.number().int(),
});
export const objectRecord = named(
  "CustomRecord",
  z.strictObject({
    id: z.string(),
    objectId: z.string(),
    name: z.string(),
    values: z.record(z.string(), fieldValue).describe("Field id to value."),
    createdAt: isoTime,
    updatedAt: isoTime,
    rev: storedRev,
  }),
);
export const objectRecordPage = page(objectRecord);

/* Assets */

export const asset = named(
  "Asset",
  z.strictObject({
    ownerId: z.string().optional(),
    id: z.string(),
    number: z.string(),
    accountId: z.string(),
    orderId: z.string(),
    contractId: z.string(),
    lineId: z.string(),
    productId: z.string(),
    productName: z.string(),
    sku: z.string(),
    config: z.record(z.string(), z.array(z.string())).nullable(),
    configSummary: z.string(),
    qty: z.number().int(),
    termMonths: z.number().int(),
    termStart: z.string(),
    termEnd: z.string().nullable(),
    currency,
    netPriceMinor: z.number().int(),
    netBasisDays: z.number().int().optional(),
    customerType: z.enum(["new", "existing"]),
    adjust: priceAdjust.optional(),
    priceAsOf: isoTime.optional(),
    status: z.enum(["active", "removed"]),
    origin: z.strictObject({ type: z.enum(["order", "amendment"]), id: z.string() }),
    pricing: pricedLine,
    revisions: z.array(
      z.strictObject({
        at: isoTime,
        amendmentId: z.string(),
        description: z.string(),
        qtyBefore: z.number().int(),
        qtyAfter: z.number().int(),
        netBeforeMinor: z.number().int(),
        netAfterMinor: z.number().int(),
      }),
    ),
    createdAt: isoTime,
    updatedAt: isoTime,
    rev: storedRev,
  }),
  "One sold line as the customer holds it, kept up to date by amendments.",
);
export const assetPage = page(asset);

/* Recycle bin */

const binKind = z.enum(["account", "order", "contract"]);
export const binItems = z.strictObject({
  data: z.array(
    named(
      "BinItem",
      z.strictObject({
        kind: binKind,
        id: z.string(),
        label: z.string(),
        detail: z.string(),
        deletedAt: isoTime,
        via: z
          .strictObject({ kind: binKind, id: z.string(), label: z.string() })
          .nullable()
          .describe("The record it was removed together with, if any."),
      }),
    ),
  ),
});
export const binEmptied = z.strictObject({ removed: z.number().int() });

/* Activity, related records and search */

export const activityList = z.strictObject({
  data: z.array(
    named(
      "ActivityEvent",
      z.strictObject({
        at: isoTime,
        type: z.enum([
          "created",
          "updated",
          "status",
          "signed",
          "applied",
          "related",
          "task_done",
          "note",
        ]),
        title: z.string(),
        detail: z.string().optional(),
        noteId: z.string().optional(),
        href: z.string().optional(),
      }),
      "One line in a record's timeline, newest first.",
    ),
  ),
});
export const relatedList = z.strictObject({
  data: z.array(
    named(
      "RelatedRecord",
      z.strictObject({
        type: z.enum(["account", "order", "contract", "asset", "amendment"]),
        id: z.string(),
        label: z.string(),
        status: z.string().optional(),
        relation: z.string(),
        href: z.string(),
        detail: z
          .string()
          .optional()
          .describe("Key facts for the row: a total, a date, a quantity."),
      }),
    ),
  ),
});
export const searchResults = z.strictObject({
  data: z.array(
    named(
      "SearchResult",
      z.strictObject({
        kind: z.enum([
          "account",
          "order",
          "contract",
          "asset",
          "amendment",
          "task",
          "obligation",
          "product",
        ]),
        id: z.string(),
        label: z.string(),
        detail: z.string(),
        href: z.string(),
      }),
    ),
  ),
});
