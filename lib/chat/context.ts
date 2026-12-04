import { z } from "zod";

/**
 * Page context the browser may send with a chat message: which page the visitor is on and, on a
 * record page, which record. It is validated strictly because two of its fields reach the model:
 * the record type comes from a closed list and the id from a fixed format whose prefix must match
 * the type, so nothing free-form is ever interpolated into the prompt. Shared by the client (to build it)
 * and the server (to validate it), so it must not import server-only code.
 */

/** Record types a page can show, with the id prefix each one uses. */
export const CONTEXT_RECORD_TYPES = {
  account: "acc",
  order: "ord",
  contract: "ctr",
  asset: "ast",
  amendment: "amd",
} as const;

export type ContextRecordType = keyof typeof CONTEXT_RECORD_TYPES;

const TYPES = Object.keys(CONTEXT_RECORD_TYPES) as [ContextRecordType, ...ContextRecordType[]];

/** Path characters of this app's own routes only (lowercase segments, ids, brackets are never sent). */
const ROUTE = /^\/[a-z0-9_/-]{0,119}$/;
const RECORD_ID = /^[a-z]{3}_[a-z0-9]{8}$/;

export const pageContextSchema = z
  .strictObject({
    route: z.string().regex(ROUTE, "Invalid route"),
    recordType: z.enum(TYPES).optional(),
    recordId: z.string().regex(RECORD_ID, "Invalid record id").optional(),
  })
  .refine((c) => (c.recordType === undefined) === (c.recordId === undefined), {
    message: "recordType and recordId go together",
    path: ["recordId"],
  })
  .refine(
    (c) =>
      // Refinements all run even after one fails, so a half-given pair must not throw here.
      c.recordType === undefined ||
      c.recordId === undefined ||
      c.recordId.startsWith(`${CONTEXT_RECORD_TYPES[c.recordType]}_`),
    { message: "recordId does not match recordType", path: ["recordId"] },
  );

export type PageContext = z.infer<typeof pageContextSchema>;

const SEGMENT_TYPE: Record<string, ContextRecordType> = {
  accounts: "account",
  orders: "order",
  contracts: "contract",
  assets: "asset",
  amendments: "amendment",
};

/**
 * Derives the context from the browser's current path, e.g. /quote-to-cash/orders/ord_ab12cd34/quote.
 * Returns undefined for paths the schema would refuse, so an odd URL can never block a message.
 */
export function contextFromPath(pathname: string): PageContext | undefined {
  const path = pathname.split(/[?#]/)[0] ?? "";
  const segs = path.split("/").filter(Boolean);
  const [app, list, id] = segs;
  const type = app === "quote-to-cash" && list ? SEGMENT_TYPE[list] : undefined;
  const candidate: Record<string, string> = { route: segs.length ? `/${segs.join("/")}` : "/" };
  if (type && id && id.startsWith(`${CONTEXT_RECORD_TYPES[type]}_`)) {
    candidate.recordType = type;
    candidate.recordId = id;
  }
  const parsed = pageContextSchema.safeParse(candidate);
  return parsed.success ? parsed.data : undefined;
}

/**
 * The one sentence the system prompt gets. Built only from validated, closed-format values.
 */
export function contextLine(c: PageContext | undefined): string {
  if (!c) return "";
  if (c.recordType && c.recordId) return `The user is viewing ${c.recordType} ${c.recordId}.`;
  return `The user is on the page ${c.route}.`;
}
