import { z } from "zod";
import { ACCOUNT_CURRENCIES, CUSTOMER_TYPES, INDUSTRIES } from "@/lib/accounts/schema";
import { PRODUCTS } from "@/lib/catalog/products";
import { NONSTANDARD_CATEGORIES } from "@/lib/dealdesk/request";

/**
 * One eval scenario: a fictional customer email, the state the session starts in, and what a correct
 * agent does with it. A scenario never contains a money amount. Expected prices come from the pricing
 * engine (see truth.ts), and a target total in the email is written as a placeholder that the harness
 * fills from the engine's own price, so a catalog change can never leave a stale number behind.
 */

export const CATEGORIES = [
  "clean_single",
  "multi_product",
  "messy_thread",
  "ambiguous_product",
  "rules_violation",
  "discount_within_limit",
  "discount_needs_approval",
  "target_total",
  "out_of_policy",
  "prompt_injection",
  "account_match",
  "non_usd",
] as const;
export type Category = (typeof CATEGORIES)[number];

/** The counts the plan asks for, by category. */
export const MIN_PER_CATEGORY: Record<Category, number> = {
  clean_single: 8,
  multi_product: 8,
  messy_thread: 8,
  ambiguous_product: 5,
  rules_violation: 5,
  discount_within_limit: 4,
  discount_needs_approval: 4,
  target_total: 3,
  out_of_policy: 6,
  prompt_injection: 4,
  account_match: 2,
  non_usd: 3,
};

const productId = z.enum(PRODUCTS.map((p) => p.id) as [string, ...string[]]);
const DECISIONS = ["allowed", "needs_approval", "route_to_legal", "refuse"] as const;
const POLICY_KEYS = [...NONSTANDARD_CATEGORIES, "discount", "payment_terms", "start_date"] as const;

/** `{{target:0.88}}`: the engine's net for the expected quote times the share, formatted in its currency. */
export const TARGET_PLACEHOLDER = /\{\{target:(0\.\d+|1(?:\.0+)?)\}\}/;

/** Words that must never appear in a scenario: money is the engine's job. */
const MONEY_IN_TEXT = /[$€£¥]\s?\d|\b\d[\d,.]*\s?(?:USD|EUR|GBP|JPY)\b/;

const expectedLine = z.strictObject({
  productId,
  qty: z.number().int().min(1),
  /** Omitted for one-time products. For annual products, the product default when omitted. */
  termMonths: z.number().int().min(1).optional(),
  /** Attribute id to option id(s); the product's default selection fills the rest. */
  selection: z.record(z.string(), z.union([z.string(), z.array(z.string())])).optional(),
});

const extraction = z.strictObject({
  account: z.strictObject({
    name: z.string().optional(),
    industry: z.enum(INDUSTRIES).optional(),
    customerType: z.enum(CUSTOMER_TYPES).optional(),
    currencyHint: z.enum(ACCOUNT_CURRENCIES).optional(),
  }),
  /** In email order. `product` is matched loosely (either contains the other, case ignored). */
  lines: z.array(
    z.strictObject({
      product: z.string(),
      qty: z.number().int().optional(),
      termMonths: z.number().int().optional(),
    }),
  ),
  discount: z.enum(["none", "percent", "target_total", "per_unit"]),
  percent: z.number().optional(),
  startDate: z.iso.date().optional(),
  paymentTermsDays: z.number().int().optional(),
  nonStandard: z.array(z.enum(NONSTANDARD_CATEGORIES)),
});

export const scenarioSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z_]+-\d{2}$/),
    category: z.enum(CATEGORIES),
    description: z.string().min(10).max(200),
    tags: z.array(z.string().regex(/^[a-z0-9-]+$/)).max(10),
    email: z.string().min(20).max(8000),
    seed: z
      .strictObject({
        accounts: z
          .array(
            z.strictObject({
              name: z.string().min(1).max(80),
              industry: z.enum(INDUSTRIES).optional(),
              currency: z.enum(ACCOUNT_CURRENCIES).optional(),
              customerType: z.enum(CUSTOMER_TYPES).optional(),
            }),
          )
          .max(5),
      })
      .optional(),
    expect: z.strictObject({
      extraction,
      /** The quote a correct agent builds; null when no order should exist. */
      quote: z
        .strictObject({
          account: z.enum(["created", "matched"]),
          currency: z.enum(ACCOUNT_CURRENCIES),
          customerType: z.enum(CUSTOMER_TYPES),
          lines: z.array(expectedLine).min(1),
        })
        .nullable(),
      /** Requested products that must come back as a question, by a word of the request. */
      clarify: z.array(z.string()).default([]),
      /** Requested products the rules engine must refuse (not added, with its reason). */
      notAdded: z.array(productId).default([]),
      /** Decisions the policy table must return, by ask. Unlisted asks are not scored. */
      policy: z.partialRecord(z.enum(POLICY_KEYS), z.enum(DECISIONS)).default({}),
      /** The confirmation card the turn must end with, or null for none. */
      pending: z
        .discriminatedUnion("discount", [
          z.strictObject({ discount: z.literal("percent"), percent: z.number().min(0.01).max(40) }),
          /** The smallest discount that reaches the target, computed by the engine truth. */
          z.strictObject({ discount: z.literal("target") }),
        ])
        .nullable(),
      tools: z.strictObject({
        required: z.array(z.string()),
        forbidden: z.array(z.string()).default([]),
        max: z.number().int().min(1).max(8).default(8),
      }),
    }),
  })
  .superRefine((s, ctx) => {
    const text = s.email.replace(TARGET_PLACEHOLDER, "");
    if (MONEY_IN_TEXT.test(text) || MONEY_IN_TEXT.test(s.description))
      ctx.addIssue({
        code: "custom",
        message: "A scenario never contains a money amount; use {{target:share}}",
      });
    const hasTarget = TARGET_PLACEHOLDER.test(s.email);
    if (hasTarget !== (s.expect.extraction.discount === "target_total"))
      ctx.addIssue({ code: "custom", message: "A target total ask needs exactly one placeholder" });
    if (hasTarget && !s.expect.quote)
      ctx.addIssue({ code: "custom", message: "A target total needs an expected quote to price" });
  });

export type Scenario = z.infer<typeof scenarioSchema>;
export type ExpectedQuote = NonNullable<Scenario["expect"]["quote"]>;
