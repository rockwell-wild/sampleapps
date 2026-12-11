import "@/lib/zod-config";
import { z } from "zod";
import { accountFieldsSchema } from "@/lib/accounts/schema";
import { CATEGORIES } from "@/lib/catalog/types";
import { condSchema, configModelSchema } from "@/lib/rules/types";
import { currency, fieldChange, isoTime, named, page } from "./kit";

/* Accounts, the catalog, pricing and orders. */

named("Condition", condSchema, "A rule condition: an option, or all, any or not of conditions.");

export const account = named(
  "Account",
  accountFieldsSchema.extend({
    ownerId: z.string().optional(),
    history: z.array(fieldChange).optional(),
    id: z.string(),
    seed: z.string(),
    rev: z.number().int(),
    createdAt: isoTime,
    updatedAt: isoTime,
  }),
);
export const accountPage = page(account);

const customerType = z.enum(["new", "existing"]);
const selection = z.record(z.string(), z.union([z.string(), z.array(z.string())]).optional());
const normalized = z.record(z.string(), z.array(z.string()));

const violation = named(
  "Violation",
  z.strictObject({
    ruleId: z.string(),
    kind: z.enum([
      "requires",
      "excludes",
      "required",
      "qty",
      "group_min",
      "group_max",
      "unknown_option",
      "single_only",
    ]),
    message: z.string(),
    options: z.array(z.string()),
  }),
);

const evaluation = named(
  "Evaluation",
  z.strictObject({
    valid: z.boolean(),
    normalized,
    violations: z.array(violation),
    optionState: z.record(
      z.string(),
      z.strictObject({
        ref: z.string(),
        selected: z.boolean(),
        included: z.boolean(),
        disabled: z.boolean(),
        reasons: z.array(z.string()),
      }),
    ),
  }),
  "A configuration checked against the product's rules.",
);

/* ------------------------------- catalog -------------------------------- */

const productKind = z.enum(["standalone", "configurable", "parametric", "ramp", "uplift"]);
const category = z.enum(CATEGORIES as ["Software", "Services", "Hardware", "Support"]);
const billing = z.enum(["annual", "one_time"]);

export const productSummaries = z.strictObject({
  data: z.array(
    z.strictObject({
      id: z.string(),
      sku: z.string(),
      name: z.string(),
      category,
      kind: productKind,
      description: z.string(),
      unit: z.string(),
      billing,
      listUnitMinor: z.number().int(),
      flagship: z.boolean(),
      currency: z.literal("USD"),
    }),
  ),
});

const sampleInput = z.strictObject({
  qty: z.number().int(),
  termMonths: z.number().int(),
  selection: selection.optional(),
  customerType: customerType.optional(),
});

export const product = named(
  "Product",
  z.strictObject({
    id: z.string(),
    sku: z.string(),
    name: z.string(),
    category,
    kind: productKind,
    description: z.string(),
    tags: z.array(z.string()),
    unit: z.string(),
    billing,
    listUnitMinor: z.number().int(),
    costUnitMinor: z.number().int(),
    minQty: z.number().int(),
    maxQty: z.number().int(),
    defaultQty: z.number().int(),
    defaultTermMonths: z.number().int(),
    termOptions: z.array(z.number().int()).optional(),
    volumeTiers: z
      .array(z.strictObject({ minQty: z.number().int(), discountBps: z.number().int() }))
      .optional(),
    promotions: z
      .array(
        z.strictObject({
          id: z.string(),
          label: z.string(),
          discountBps: z.number().int(),
          startDate: isoTime,
          endDate: isoTime,
          eligibility: z
            .strictObject({
              minQty: z.number().int().optional(),
              minTermMonths: z.number().int().optional(),
              customerTypes: z.array(customerType).optional(),
            })
            .optional(),
        }),
      )
      .optional(),
    rebate: z
      .strictObject({
        id: z.string(),
        label: z.string(),
        thresholdMinor: z.number().int(),
        rateBps: z.number().int(),
      })
      .optional(),
    ramp: z
      .strictObject({
        dimension: z.enum(["quantity", "price"]),
        years: z.array(z.strictObject({ year: z.number().int(), bps: z.number().int() })),
      })
      .optional(),
    uplift: z.strictObject({ annualBps: z.number().int(), capBps: z.number().int() }).optional(),
    config: configModelSchema.optional(),
    defaultSelection: selection.optional(),
    presets: z
      .array(
        z.strictObject({
          id: z.string(),
          label: z.string(),
          description: z.string(),
          selection,
        }),
      )
      .optional(),
    flagship: z.boolean().optional(),
    viewer: z.literal("desk").optional(),
    pairsWith: z
      .array(
        z.strictObject({
          productId: z.string(),
          reason: z.string(),
          matchSelection: z.literal("frame-color").optional(),
        }),
      )
      .optional(),
    bundleDiscountBps: z.number().int().optional(),
    samples: z
      .array(
        z.strictObject({
          id: z.string(),
          label: z.string(),
          description: z.string(),
          input: sampleInput,
        }),
      )
      .optional(),
  }),
);

export const configureResult = z.strictObject({
  valid: z.boolean(),
  configurable: z.boolean(),
  normalized,
  violations: z.array(z.string()),
  disabled: z
    .record(z.string(), z.array(z.string()))
    .describe("Why each unselectable option is off."),
});

/* -------------------------------- pricing ------------------------------- */

export const priceAdjust = named(
  "PriceAdjust",
  z.strictObject({
    discountBps: z.number().int().optional(),
    discountReason: z.string().optional(),
    upliftAnnualBps: z.number().int().optional(),
    rampBps: z.array(z.number().int()).optional(),
    rampPeriod: z.enum(["monthly", "quarterly", "yearly"]).optional(),
    periodDiscountBps: z.array(z.number().int()).optional(),
    billing: z.enum(["annual", "quarterly"]).optional(),
  }),
  "Deal-desk changes to a line. Amounts in basis points (100 = 1%).",
);

export const pricedLine = named(
  "PricedLine",
  z.strictObject({
    ok: z.literal(true),
    productId: z.string(),
    currency,
    qty: z.number().int(),
    termMonths: z.number().int(),
    selection: normalized.optional(),
    grossListMinor: z.number().int(),
    scheduledListMinor: z.number().int().optional(),
    scheduleDiscountBps: z.number().int().optional(),
    netTotalMinor: z.number().int(),
    rebateMinor: z.number().int(),
    effectiveNetTotalMinor: z.number().int(),
    costTotalMinor: z.number().int(),
    marginBps: z.number().int().nullable(),
    effectiveMarginBps: z.number().int().nullable(),
    steps: z.array(
      z.strictObject({
        id: z.string(),
        kind: z.enum([
          "list",
          "adder",
          "ramp",
          "uplift",
          "volume",
          "promo",
          "discount",
          "net",
          "rebate",
        ]),
        label: z.string(),
        reason: z.string(),
        deltaMinor: z.number().int(),
        runningMinor: z.number().int(),
        marginBps: z.number().int().nullable(),
        applied: z.boolean(),
      }),
    ),
    schedule: z.array(
      z.strictObject({
        year: z.number().int(),
        qty: z.number(),
        unitListMinor: z.number().int(),
        listMinor: z.number().int(),
        netMinor: z.number().int(),
        capped: z.boolean(),
      }),
    ),
    periods: z
      .array(
        z.strictObject({
          index: z.number().int(),
          label: z.string(),
          startMonth: z.number().int(),
          months: z.number().int(),
          qty: z.number(),
          listMinor: z.number().int(),
          discountBps: z.number().int(),
          netMinor: z.number().int(),
        }),
      )
      .optional(),
    invoices: z
      .array(
        z.strictObject({
          label: z.string(),
          month: z.number().int(),
          amountMinor: z.number().int(),
        }),
      )
      .optional(),
    warnings: z.array(z.string()),
    evaluation: evaluation.optional(),
  }),
  "A priced line with its explainable trace. Money in minor units of `currency`.",
);

/* -------------------------------- orders -------------------------------- */

export const orderLine = named(
  "OrderLine",
  z.strictObject({
    id: z.string(),
    productId: z.string(),
    productName: z.string(),
    sku: z.string(),
    qty: z.number().int(),
    termMonths: z.number().int(),
    selection: normalized.optional(),
    customerType,
    pricing: pricedLine,
    adjust: priceAdjust.optional(),
    group: z.string().optional(),
    asOf: isoTime,
    addedAt: isoTime,
  }),
);

const orderHead = {
  ownerId: z.string().optional(),
  id: z.string(),
  number: z.string(),
  accountId: z.string(),
  currency,
  status: z.enum(["draft", "active"]),
  contractId: z.string().nullable().optional(),
  renewsContractId: z.string().optional(),
  startsOn: isoTime.optional(),
  approvals: z
    .array(
      z.strictObject({
        at: isoTime,
        action: z.enum(["requested", "approved", "rejected"]),
        actor: z.string(),
        comment: z.string().optional(),
        fingerprint: z.string(),
      }),
    )
    .optional(),
  finalized: z
    .strictObject({
      at: isoTime,
      by: z.string(),
      key: z.string().describe("The lines as they were when finalized; a change reopens the cart."),
    })
    .nullable()
    .optional(),
  history: z.array(fieldChange).optional(),
  rev: z.number().int(),
  createdAt: isoTime,
  updatedAt: isoTime,
};

export const order = named("Order", z.strictObject({ ...orderHead, lines: z.array(orderLine) }));

export const orderSummaryPage = page(
  named(
    "OrderSummary",
    z.strictObject({
      ...orderHead,
      lineCount: z.number().int(),
      netMinor: z.number().int().describe("Net total in minor units of `currency`."),
    }),
    "An order without its lines; `GET /api/v1/orders/{id}` returns them.",
  ),
);

export const linesAdded = z.strictObject({ rev: z.number().int(), added: z.array(orderLine) });
export const linesEdited = z.strictObject({ rev: z.number().int(), updated: z.array(orderLine) });
export const linesRemoved = z.strictObject({ rev: z.number().int(), removed: z.number().int() });
export const linesArranged = z.strictObject({
  rev: z.number().int(),
  order: z.array(z.string()),
  groups: z.record(z.string(), z.string()).describe("Line id to group name."),
});

const band = { lowBps: z.number().int(), highBps: z.number().int() };
const confidence = z.enum(["high", "medium", "low"]);

export const pricePlan = z.strictObject({
  mode: z.enum(["target", "smart"]),
  netNow: z.number().int(),
  alreadyAtTarget: z.boolean(),
  options: z.array(
    z.strictObject({
      id: z.string(),
      label: z.string(),
      detail: z.string(),
      withinFloor: z.boolean(),
      reachesTarget: z.boolean(),
      edits: z.array(z.strictObject({ lineId: z.string(), adjust: priceAdjust.nullable() })),
      netBefore: z.number().int(),
      netAfter: z.number().int(),
      marginAfterBps: z.number().int().nullable(),
      blendedDiscountBps: z.number().int(),
      linesBelowFloor: z.number().int(),
      linesBelowCost: z.number().int(),
      needsApproval: z.boolean(),
      shortfallMinor: z.number().int(),
    }),
  ),
  evidence: z
    .strictObject({
      deals: z.number().int(),
      lines: z.number().int(),
      medianBps: z.number().int(),
      ...band,
      confidence,
      similar: z.array(
        z.strictObject({
          orderNumber: z.string(),
          account: z.string(),
          netMinor: z.number().int(),
          discountBps: z.number().int(),
          lines: z.number().int(),
        }),
      ),
      perLine: z.array(
        z.strictObject({
          lineId: z.string(),
          productName: z.string(),
          recommendedBps: z.number().int(),
          count: z.number().int(),
          ...band,
          basis: z.enum(["product", "category", "all deals", "none"]),
          confidence,
        }),
      ),
    })
    .nullable(),
});
