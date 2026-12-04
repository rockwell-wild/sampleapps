import "@/lib/zod-config";
import { z } from "zod";

/** An option reference: "<attributeId>:<optionId>". */
export const optionRef = z.string().regex(/^[a-z0-9_]+:[a-z0-9_]+$/);
export type OptionRef = z.infer<typeof optionRef>;

export type Cond = { opt: OptionRef } | { all: Cond[] } | { any: Cond[] } | { not: Cond };

export const condSchema: z.ZodType<Cond> = z.lazy(() =>
  z.union([
    z.strictObject({ opt: optionRef }),
    z.strictObject({ all: z.array(condSchema).min(1) }),
    z.strictObject({ any: z.array(condSchema).min(1) }),
    z.strictObject({ not: condSchema }),
  ]),
);

const id = z.string().regex(/^[a-z0-9_]+$/);

export const priceSchema = z.strictObject({
  /** per_unit: added to the unit price (x qty). flat: added once per year. All annual, in USD minor units. */
  mode: z.enum(["per_unit", "flat"]),
  amountMinor: z.number().int(),
});

export const optionSchema = z.strictObject({
  id,
  label: z.string().min(1),
  description: z.string().optional(),
  price: priceSchema.optional(),
  /** Optional unit cost (annual) for margin math, same modes as price. */
  cost: priceSchema.optional(),
  /** A colour shown next to the option, as #rrggbb. Decoration only: it never affects rules or price. */
  swatch: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/)
    .optional(),
});

export const attributeSchema = z.strictObject({
  id,
  label: z.string().min(1),
  type: z.enum(["single", "multi"]),
  required: z.boolean().optional(),
  options: z.array(optionSchema).min(1),
});

export const ruleSchema = z.discriminatedUnion("type", [
  z.strictObject({
    id,
    type: z.literal("requires"),
    when: condSchema,
    needs: condSchema,
    message: z.string(),
  }),
  z.strictObject({
    id,
    type: z.literal("excludes"),
    a: condSchema,
    b: condSchema,
    message: z.string(),
  }),
  z.strictObject({
    id,
    type: z.literal("requiredIf"),
    attribute: id,
    when: condSchema,
    message: z.string(),
  }),
  z.strictObject({
    id,
    type: z.literal("qty"),
    when: condSchema.optional(),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
    message: z.string(),
  }),
  z.strictObject({
    id,
    type: z.literal("group"),
    options: z.array(optionRef).min(1),
    min: z.number().int().optional(),
    max: z.number().int().optional(),
    when: condSchema.optional(),
    message: z.string(),
  }),
  z.strictObject({
    id,
    type: z.literal("includes"),
    when: condSchema,
    options: z.array(optionRef).min(1),
    label: z.string(),
  }),
]);

export const configModelSchema = z.strictObject({
  attributes: z.array(attributeSchema).min(1),
  rules: z.array(ruleSchema),
});

export type Rule = z.infer<typeof ruleSchema>;
export type ConfigOption = z.infer<typeof optionSchema>;
export type ConfigAttribute = z.infer<typeof attributeSchema>;
export type ConfigModel = z.infer<typeof configModelSchema>;

/** attributeId -> selected option id (single) or ids (multi). Missing or [] = nothing selected. */
export type Selection = Record<string, string | string[] | undefined>;

export type ViolationKind =
  | "requires"
  | "excludes"
  | "required"
  | "qty"
  | "group_min"
  | "group_max"
  | "unknown_option"
  | "single_only";

export interface Violation {
  ruleId: string;
  kind: ViolationKind;
  message: string;
  /** Selected options involved in the violation. */
  options: OptionRef[];
}

export interface OptionState {
  ref: OptionRef;
  selected: boolean;
  /** Selected automatically by an `includes` rule (price waived, cannot be removed). */
  included: boolean;
  /** Cannot be selected (or changed) in the current state. */
  disabled: boolean;
  /** Human-readable reasons: why disabled, or what is wrong with a selected option. */
  reasons: string[];
}

export interface EvalResult {
  valid: boolean;
  normalized: Record<string, string[]>;
  violations: Violation[];
  optionState: Record<OptionRef, OptionState>;
}
