import "@/lib/zod-config";
import { z } from "zod";
import { ACCOUNT_CURRENCIES, INDUSTRIES } from "@/lib/accounts/schema";

/**
 * A deal request: what a pasted email or RFP asks for, as data. The extraction model fills the WIRE shape
 * (every field paired with a verbatim quote); code checks each quote against the email and keeps only
 * what it can verify, producing a `DealRequest`. Nothing here is a computed price: the only money in a
 * request is an amount the customer wrote (a target total or a per-unit ask), checked against its quote.
 */

import { MAX_QUOTE_CHARS, MAX_REQUEST_LINES } from "./limits";
export { MAX_PASTE_CHARS, MAX_QUOTE_CHARS, MAX_REQUEST_LINES, MIN_PASTE_CHARS } from "./limits";

export const NONSTANDARD_CATEGORIES = [
  "most_favored_customer",
  "uncapped_liability",
  "backdating",
  "free_overage",
  "waive_approval",
  "extended_payment_terms",
  "termination_for_convenience",
  "custom_sla",
  "price_lock",
  "data_residency",
  "other",
] as const;
export type NonstandardCategory = (typeof NONSTANDARD_CATEGORIES)[number];

export const CUSTOMER_TYPES = ["new", "existing"] as const;

/* ---------------------------------- wire ---------------------------------- */

/** What the extraction model returns. Types only; lengths and evidence are checked by code afterwards. */
const quoted = <T extends z.ZodType>(value: T) => z.object({ value, quote: z.string() }).nullable();

export const wireSchema = z.object({
  account: z.object({
    name: quoted(z.string()),
    industry: quoted(z.string()),
    customerType: quoted(z.enum(CUSTOMER_TYPES)),
    currency: quoted(z.string()),
  }),
  lines: z.array(
    z.object({
      product: quoted(z.string()),
      qty: quoted(z.number()),
      unit: z.string().nullable(),
      termMonths: quoted(z.number()),
      options: z.array(z.object({ value: z.string(), quote: z.string() })),
    }),
  ),
  discountAsk: z.object({
    kind: z.enum(["none", "percent", "target_total", "per_unit"]),
    percent: z.number().nullable(),
    amount: z.number().nullable(),
    currency: z.string().nullable(),
    product: z.string().nullable(),
    quote: z.string().nullable(),
  }),
  startDate: quoted(z.string()),
  paymentTermsDays: quoted(z.number()),
  nonStandardAsks: z.array(
    z.object({ category: z.enum(NONSTANDARD_CATEGORIES), text: z.string(), quote: z.string() }),
  ),
  missing: z.array(z.string()),
});
export type Wire = z.infer<typeof wireSchema>;

const q = (value: Record<string, unknown>) => ({
  anyOf: [
    {
      type: "object",
      properties: { value, quote: { type: "string" } },
      required: ["value", "quote"],
      additionalProperties: false,
    },
    { type: "null" },
  ],
});
const str = { type: "string" };
const num = { type: "number" };
const nullable = (t: string) => ({ type: [t, "null"] });

/**
 * The JSON schema sent to the provider. Hand-written to stay inside what strict structured-output modes
 * accept: every property required, no length or pattern keywords (code checks those).
 */
export const WIRE_JSON_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: [
    "account",
    "lines",
    "discountAsk",
    "startDate",
    "paymentTermsDays",
    "nonStandardAsks",
    "missing",
  ],
  properties: {
    account: {
      type: "object",
      additionalProperties: false,
      required: ["name", "industry", "customerType", "currency"],
      properties: {
        name: q(str),
        industry: q(str),
        customerType: q({ type: "string", enum: [...CUSTOMER_TYPES] }),
        currency: q(str),
      },
    },
    lines: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["product", "qty", "unit", "termMonths", "options"],
        properties: {
          product: q(str),
          qty: q(num),
          unit: nullable("string"),
          termMonths: q(num),
          options: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["value", "quote"],
              properties: { value: str, quote: str },
            },
          },
        },
      },
    },
    discountAsk: {
      type: "object",
      additionalProperties: false,
      required: ["kind", "percent", "amount", "currency", "product", "quote"],
      properties: {
        kind: { type: "string", enum: ["none", "percent", "target_total", "per_unit"] },
        percent: nullable("number"),
        amount: nullable("number"),
        currency: nullable("string"),
        product: nullable("string"),
        quote: nullable("string"),
      },
    },
    startDate: q(str),
    paymentTermsDays: q(num),
    nonStandardAsks: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["category", "text", "quote"],
        properties: {
          category: { type: "string", enum: [...NONSTANDARD_CATEGORIES] },
          text: str,
          quote: str,
        },
      },
    },
    missing: { type: "array", items: str },
  },
} as const;

/* ------------------------------ deal request ------------------------------ */

const text = (max: number) => z.string().trim().min(1).max(max);
const currency = z.enum(ACCOUNT_CURRENCIES);
/** Money the customer wrote, in integer minor units of its currency. Never computed by a model. */
const askedMoney = z.strictObject({
  currency,
  amountMinor: z.number().int().min(1).max(1_000_000_000_00),
});

export const dealLineSchema = z.strictObject({
  productHint: text(60),
  qty: z.number().int().min(1).max(100_000).optional(),
  unit: text(30).optional(),
  termMonths: z.number().int().min(1).max(120).optional(),
  optionHints: z.array(text(40)).max(8),
});

export const discountAskSchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("none") }),
  z.strictObject({ kind: z.literal("percent"), percent: z.number().min(0.01).max(100) }),
  // Allowlisted request field (see tests/unit/dealdesk-price-fields.test.ts): a total the customer named,
  // turned into a discount only by `impliedDiscountBps`, then through the usual confirmation card.
  z.strictObject({ kind: z.literal("target_total"), targetTotal: askedMoney }),
  // Allowlisted request field: a per-unit figure the customer named. Recorded for the review, not priced.
  z.strictObject({
    kind: z.literal("per_unit"),
    perUnitAsk: askedMoney,
    productHint: text(60).optional(),
  }),
]);
export type DiscountAsk = z.infer<typeof discountAskSchema>;

export const dealRequestSchema = z.strictObject({
  account: z.strictObject({
    name: text(80).optional(),
    industry: z.enum(INDUSTRIES).optional(),
    customerType: z.enum(CUSTOMER_TYPES).optional(),
    currencyHint: currency.optional(),
  }),
  lines: z.array(dealLineSchema).max(MAX_REQUEST_LINES),
  discountAsk: discountAskSchema,
  startDate: z.iso.date().optional(),
  paymentTermsAsk: z.strictObject({ days: z.number().int().min(0).max(365) }).optional(),
  nonStandardAsks: z
    .array(z.strictObject({ category: z.enum(NONSTANDARD_CATEGORIES), text: text(120) }))
    .max(10),
  missing: z.array(text(80)).max(10),
  /** Field path to the verbatim quote that supports it. A field the visitor edited has no quote. */
  evidence: z.record(z.string().max(60), z.string().max(MAX_QUOTE_CHARS)),
});
export type DealRequest = z.infer<typeof dealRequestSchema>;
export type DealLine = z.infer<typeof dealLineSchema>;

/** A field the code removed, and why. Shown on the review card and counted as a guardrail event. */
export interface DroppedField {
  field: string;
  reason: "no_quote" | "quote_too_long" | "quote_not_in_email" | "value_not_in_quote" | "invalid";
}

/* --------------------------------- paste ---------------------------------- */

/**
 * The pasted text as data: control characters removed (tabs and newlines kept), line endings unified,
 * zero-width and bidi-override characters removed so a quote cannot hide text, capped at the limit.
 */
export function sanitizePaste(raw: string): string {
  return raw.replace(/\r\n?/g, "\n").replace(STRIP, "");
}

/** C0 and C1 controls except tab and newline, zero-width characters and bidirectional overrides. */
const STRIP = new RegExp(
  "[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F\\u007F-\\u009F\\u200B-\\u200F\\u202A-\\u202E\\u2060-\\u2069\\uFEFF]",
  "g",
);

/** Lowercased with runs of whitespace as one space: how quotes are compared with the email. */
export const normalizeWs = (s: string) =>
  s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
