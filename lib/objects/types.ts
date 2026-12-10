/** Custom objects: a definition (the fields) and records that follow it. Pure data and pure validation. */

import { isId } from "@/lib/ids";

export const FIELD_TYPES = [
  "text",
  "longtext",
  "number",
  "currency",
  "date",
  "checkbox",
  "picklist",
  "email",
  "url",
  "lookup",
] as const;
export type FieldType = (typeof FIELD_TYPES)[number];

export const FIELD_TYPE_LABEL: Record<FieldType, string> = {
  text: "Text",
  longtext: "Long text",
  number: "Number",
  currency: "Currency (USD)",
  date: "Date",
  checkbox: "Checkbox",
  picklist: "Picklist",
  email: "Email",
  url: "URL",
  lookup: "Lookup to an account",
};

export interface FieldDef {
  /** Stable API name, lowercase with underscores. Never changes once created. */
  id: string;
  label: string;
  type: FieldType;
  required: boolean;
  /** Picklist values. */
  options?: string[];
}

export interface ObjectDef {
  id: string;
  /** URL and API name of the object, e.g. "installation". */
  api: string;
  label: string;
  plural: string;
  description: string;
  fields: FieldDef[];
  createdAt: string;
  updatedAt: string;
}

export type FieldValue = string | number | boolean | null;

export interface ObjectRecord {
  id: string;
  objectId: string;
  /** The record's title, shown in lists and links. */
  name: string;
  values: Record<string, FieldValue>;
  createdAt: string;
  updatedAt: string;
}

export const MAX_OBJECTS = 8;
export const MAX_FIELDS = 25;
export const MAX_RECORDS_PER_OBJECT = 100;
export const MAX_OPTIONS = 20;

export const API_NAME = /^[a-z][a-z0-9_]{1,23}$/;
export const FIELD_ID = /^[a-z][a-z0-9_]{0,29}$/;
/** Names the app already uses for routes under /quote-to-cash, so a custom object cannot shadow them. */
export const RESERVED_API_NAMES = [
  "account",
  "accounts",
  "orders",
  "catalog",
  "contracts",
  "assets",
  "amendments",
  "obligations",
  "tasks",
  "bin",
  "settings",
  "admin",
  "objects",
];

/** "Site Visit" becomes "site_visit": a safe API name from a label. */
export function apiNameFrom(label: string): string {
  return label
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .replace(/^[^a-z]+/, "")
    .slice(0, 24);
}

/** A field id from a label, unique among the ones already in use. */
export function fieldIdFrom(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = apiNameFrom(label).slice(0, 26) || "field";
  let id = base;
  for (let i = 2; used.has(id); i++) id = `${base}_${i}`;
  return id;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isRealDate(v: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v);
}

export function isSafeUrl(v: string): boolean {
  try {
    const u = new URL(v);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

export interface Validated {
  values: Record<string, FieldValue>;
  errors: Record<string, string>;
}

/**
 * Checks and normalizes a record's values against its object's fields. Unknown keys are errors, so a
 * typo never silently disappears. Empty optional values become null.
 */
export function validateValues(
  fields: FieldDef[],
  input: Record<string, unknown>,
  opts: { partial?: boolean } = {},
): Validated {
  const values: Record<string, FieldValue> = {};
  const errors: Record<string, string> = {};
  const known = new Set(fields.map((f) => f.id));
  for (const k of Object.keys(input)) if (!known.has(k)) errors[k] = "Unknown field";
  for (const f of fields) {
    if (!(f.id in input)) {
      if (!opts.partial && f.required) errors[f.id] = `${f.label} is required`;
      continue;
    }
    const raw = input[f.id];
    const empty =
      raw === null || raw === undefined || (typeof raw === "string" && raw.trim() === "");
    if (f.type === "checkbox") {
      if (typeof raw !== "boolean" && !empty) errors[f.id] = "Must be true or false";
      else values[f.id] = raw === true;
      continue;
    }
    if (empty) {
      values[f.id] = null;
      if (f.required) errors[f.id] = `${f.label} is required`;
      continue;
    }
    switch (f.type) {
      case "text":
      case "longtext": {
        const s = String(raw).trim();
        const max = f.type === "text" ? 200 : 2000;
        if (typeof raw !== "string") errors[f.id] = "Must be text";
        else if (s.length > max) errors[f.id] = `At most ${max} characters`;
        else values[f.id] = s;
        break;
      }
      case "number":
      case "currency": {
        const n = typeof raw === "number" ? raw : Number(raw);
        if (!Number.isFinite(n)) errors[f.id] = "Must be a number";
        else if (Math.abs(n) > 1e12) errors[f.id] = "Too large";
        else values[f.id] = f.type === "currency" ? Math.round(n * 100) / 100 : n;
        break;
      }
      case "date": {
        const s = String(raw);
        if (!isRealDate(s)) errors[f.id] = "Use a real date as YYYY-MM-DD";
        else values[f.id] = s;
        break;
      }
      case "picklist": {
        const s = String(raw);
        if (!f.options?.includes(s)) errors[f.id] = "Choose one of the listed values";
        else values[f.id] = s;
        break;
      }
      case "email": {
        const s = String(raw).trim();
        if (!EMAIL.test(s) || s.length > 200) errors[f.id] = "Enter a valid email";
        else values[f.id] = s;
        break;
      }
      case "url": {
        const s = String(raw).trim();
        if (!isSafeUrl(s) || s.length > 300)
          errors[f.id] = "Enter a web address starting with http or https";
        else values[f.id] = s;
        break;
      }
      case "lookup": {
        const s = String(raw);
        if (!isId("acc", s)) errors[f.id] = "Choose an account";
        else values[f.id] = s;
        break;
      }
    }
  }
  return { values, errors };
}

/** What a picklist, number or date looks like in a table cell or CSV. */
export function displayValue(
  f: FieldDef,
  v: FieldValue | undefined,
  names: Record<string, string> = {},
): string {
  if (v === null || v === undefined || v === "") return "";
  if (f.type === "checkbox") return v ? "Yes" : "No";
  if (f.type === "currency")
    return new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(Number(v));
  if (f.type === "lookup") return names[String(v)] ?? String(v);
  return String(v);
}
