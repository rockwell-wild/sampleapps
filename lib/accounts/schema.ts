import "@/lib/zod-config";
import { z } from "zod";

export const INDUSTRIES = [
  "Manufacturing",
  "Software",
  "Logistics",
  "Healthcare",
  "Retail",
  "Energy",
  "Financial Services",
  "Education",
  "Media",
  "Construction",
] as const;

export const PAYMENT_TERMS = ["Net 15", "Net 30", "Net 45", "Net 60"] as const;
export const ACCOUNT_CURRENCIES = ["USD", "EUR", "GBP", "JPY"] as const;
export const COUNTRIES = ["US", "GB", "DE", "JP"] as const;
export const CUSTOMER_TYPES = ["new", "existing"] as const;

const text = (max: number) =>
  z.string().trim().min(1, "Required").max(max, `At most ${max} characters`);

export const addressSchema = z.strictObject({
  line1: text(80),
  city: text(60),
  region: text(40),
  postalCode: text(12),
  country: z.enum(COUNTRIES),
});

export const billingContactSchema = z.strictObject({
  name: text(80),
  email: z.email("Enter a valid email").max(120),
  phone: z
    .string()
    .trim()
    .regex(/^[+0-9 ()-]{7,20}$/, "Enter a valid phone number"),
});

/** Editable account fields. Shared by the form (inline validation) and the API (PATCH/POST). */
export const accountFieldsSchema = z.strictObject({
  name: text(80),
  industry: z.enum(INDUSTRIES),
  address: addressSchema,
  billingContact: billingContactSchema,
  paymentTerms: z.enum(PAYMENT_TERMS),
  currency: z.enum(ACCOUNT_CURRENCIES),
  customerType: z.enum(CUSTOMER_TYPES),
});

export type AccountFields = z.infer<typeof accountFieldsSchema>;

export interface Account extends AccountFields {
  ownerId?: string;
  /** Field level change history, oldest first. */
  history?: import("@/lib/history").FieldChange[];
  id: string;
  /** Seed that produced the generated values. Regenerate replaces it. */
  seed: string;
  rev: number;
  createdAt: string;
  updatedAt: string;
}

type DeepPartial<T> = { [K in keyof T]?: T[K] extends object ? DeepPartial<T[K]> : T[K] };
export type AccountPatch = DeepPartial<AccountFields>;

/** PATCH body: any subset of fields (nested objects may also be partial), plus an optional rev check. */
export const accountPatchSchema = z
  .strictObject({
    name: accountFieldsSchema.shape.name.optional(),
    industry: accountFieldsSchema.shape.industry.optional(),
    address: addressSchema.partial().optional(),
    billingContact: billingContactSchema.partial().optional(),
    paymentTerms: accountFieldsSchema.shape.paymentTerms.optional(),
    currency: accountFieldsSchema.shape.currency.optional(),
    customerType: accountFieldsSchema.shape.customerType.optional(),
    rev: z.number().int().nonnegative().optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== "rev"), {
    message: "Provide at least one field to update",
  });
