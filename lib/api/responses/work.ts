import "@/lib/zod-config";
import { z } from "zod";
import { signatureMarkSchema } from "@/lib/contracts/signature-mark";
import { NOTE_KINDS } from "@/lib/notes/types";
import {
  LINK_KINDS,
  OBLIGATION_STATUSES,
  OBLIGATION_TYPES,
  OWNERS,
  PRIORITIES,
} from "@/lib/obligations/types";
import { currency, fieldChange, isoTime, named, page } from "./kit";

/* Contracts, amendments, obligations, tasks and notes. */

const isoDay = z.string().describe("A day, `YYYY-MM-DD`.");
/** Set by the store on every write; records saved before it was have none (read as 1). */
const storedRev = z.number().int().optional();

export const recordLink = named(
  "RecordLink",
  z.strictObject({
    kind: z.enum(LINK_KINDS),
    id: z.string(),
    label: z.string(),
    href: z.string(),
  }),
  "The record a task or obligation is about, with its label and app URL.",
);

/* Notes */

export const note = named(
  "Note",
  z.strictObject({
    id: z.string(),
    kind: z.enum(NOTE_KINDS),
    recordId: z.string(),
    body: z.string(),
    createdAt: isoTime,
    rev: storedRev,
  }),
);
export const noteList = z.strictObject({ data: z.array(note) });

/* Obligations */

export const obligation = named(
  "Obligation",
  z.strictObject({
    id: z.string(),
    number: z.string(),
    title: z.string(),
    description: z.string(),
    type: z.enum(OBLIGATION_TYPES),
    status: z.enum(OBLIGATION_STATUSES),
    priority: z.enum(PRIORITIES),
    owner: z.enum(OWNERS),
    dueDate: isoDay.nullable(),
    link: recordLink.nullable(),
    source: z.enum(["manual", "contract", "flow"]),
    completionNote: z.string(),
    createdAt: isoTime,
    updatedAt: isoTime,
    completedAt: isoTime.nullable(),
    history: z.array(fieldChange).optional(),
    rev: storedRev,
    overdue: z.boolean(),
    daysToDue: z
      .number()
      .int()
      .nullable()
      .describe(
        "Whole days until due, negative when late; null without a due date or once closed.",
      ),
  }),
);
export const obligationPage = page(obligation).extend({ today: isoDay });

/* Tasks */

const taskEvent = named(
  "TaskEvent",
  z.strictObject({
    at: isoTime,
    type: z.enum(["assigned", "reminded"]),
    title: z.string(),
    detail: z.string().optional(),
  }),
);

export const task = named(
  "Task",
  z.strictObject({
    id: z.string(),
    source: z
      .enum(["manual", "auto"])
      .describe("`auto` tasks are derived from the state of the records and cannot be edited."),
    title: z.string(),
    note: z.string(),
    dueDate: isoDay.nullable(),
    status: z.enum(["open", "done"]),
    link: recordLink.nullable(),
    assignee: z
      .strictObject({ name: z.string(), role: z.string(), email: z.string() })
      .nullable()
      .optional(),
    events: z.array(taskEvent).optional(),
    accountId: z.string().nullable().optional(),
    rev: z.number().int().optional(),
  }),
);
export const taskList = z.strictObject({ data: z.array(task), today: isoDay });
export const taskReminder = z.strictObject({
  task,
  email: z.strictObject({ to: z.string(), subject: z.string(), body: z.string() }),
  simulated: z.literal(true).describe("Nothing is sent: the email is returned for display."),
});

/* Contracts */

const author = { author: z.string(), authorKind: z.enum(["user", "assistant"]) };
const reply = named(
  "Reply",
  z.strictObject({ id: z.string(), ...author, createdAt: isoTime, body: z.string() }),
);
const contractStatus = z.enum(["draft", "in_review", "approved", "signed", "active"]);
const doc = z
  .record(z.string(), z.unknown())
  .describe('A ProseMirror document as JSON: `{ type: "doc", content: [...] }`.');

const contractFields = {
  ownerId: z.string().optional(),
  id: z.string(),
  number: z.string(),
  orderId: z.string(),
  accountId: z.string(),
  kind: z.enum(["master", "amendment"]),
  effectiveDate: isoDay,
  parentContractId: z.string().nullable(),
  amendmentId: z.string().nullable(),
  orderRev: z.number().int().optional(),
  renewedByContractId: z.string().optional(),
  signature: named(
    "Signature",
    z.strictObject({
      name: z.string(),
      signedAt: isoTime,
      consent: z.literal(true),
      documentHash: z.string().describe("SHA-256 of the canonical JSON of the signed document."),
      ipAddress: z.string(),
      userAgent: z.string(),
      mark: signatureMarkSchema.optional(),
      markHash: z.string().optional(),
    }),
  ).nullable(),
  reviewers: z
    .array(
      named(
        "Reviewer",
        z.strictObject({
          id: z.string(),
          name: z.string(),
          email: z.string(),
          message: z.string(),
          invitedAt: isoTime,
          status: z.enum(["invited", "approved"]),
          approvedAt: isoTime.optional(),
        }),
      ),
    )
    .optional(),
  audit: z.array(
    named(
      "ContractAuditEvent",
      z.strictObject({
        at: isoTime,
        type: z.enum([
          "created",
          "version_saved",
          "suggestion",
          "change_resolved",
          "status_changed",
          "reviewer_invited",
          "signed",
          "activated",
          "amendment_applied",
          "renewed",
        ]),
        detail: z.string(),
        actor: z.string(),
      }),
    ),
  ),
  status: contractStatus,
  changeMeta: z
    .record(z.string(), z.strictObject({ ...author, createdAt: isoTime }))
    .describe("Who made each pending tracked change, keyed by change id."),
  comments: z.record(
    z.string(),
    named(
      "CommentThread",
      z.strictObject({
        id: z.string(),
        ...author,
        createdAt: isoTime,
        body: z.string(),
        resolved: z.boolean(),
        replies: z.array(reply),
      }),
    ),
  ),
  threads: z
    .record(z.string(), z.array(reply))
    .describe("Reply threads on tracked changes, keyed by change id."),
  version: z.number().int(),
  versions: z.array(
    z.strictObject({
      n: z.number().int(),
      createdAt: isoTime,
      author: z.string(),
      note: z.string(),
      pendingChanges: z.number().int(),
      comments: z.number().int(),
    }),
  ),
  history: z.array(
    z.strictObject({
      at: isoTime,
      from: contractStatus.nullable(),
      to: contractStatus,
      by: z.string(),
    }),
  ),
  rev: z.number().int(),
  createdAt: isoTime,
  updatedAt: isoTime,
};

export const contract = named("Contract", z.strictObject({ ...contractFields, doc }));
export const contractSummary = named(
  "ContractSummary",
  z.strictObject(contractFields),
  "A contract without its document.",
);
export const contractPage = page(contractSummary);
export const contractApprovalSchema = named(
  "ContractApproval",
  z.strictObject({
    required: z.boolean(),
    reasons: z.array(z.string()).describe("Why, in plain language. Empty when not required."),
  }),
);
export const suggestion = z.strictObject({ contract, changeId: z.string() });
export const contractVersion = named(
  "ContractVersion",
  z.strictObject({
    id: z.string(),
    contractId: z.string(),
    n: z.number().int(),
    doc,
    createdAt: isoTime,
    rev: storedRev,
  }),
  "The document as it was at one version.",
);

/* Amendments */

const selection = z.record(z.string(), z.union([z.string(), z.array(z.string())]));
const amendmentOp = named(
  "AmendmentOp",
  z.discriminatedUnion("op", [
    z.strictObject({
      op: z.literal("add"),
      productId: z.string(),
      qty: z.number().int(),
      termMonths: z.number().int(),
      selection: selection.optional(),
      coTerm: z.boolean(),
    }),
    z.strictObject({ op: z.literal("remove"), assetId: z.string() }),
    z.strictObject({ op: z.literal("changeQty"), assetId: z.string(), qty: z.number().int() }),
    z.strictObject({ op: z.literal("upgrade"), assetId: z.string(), selection }),
  ]),
);
const deltaLine = named(
  "AmendmentDeltaLine",
  z.strictObject({
    opIndex: z.number().int(),
    kind: z.enum(["added", "removed", "changed"]),
    assetId: z.string().nullable(),
    productName: z.string(),
    description: z.string(),
    qtyBefore: z.number().int().nullable(),
    qtyAfter: z.number().int().nullable(),
    proration: z
      .strictObject({ remainingDays: z.number().int(), totalDays: z.number().int() })
      .nullable(),
    deltaMinor: z.number().int().describe("Signed price change in minor units."),
    note: z.string(),
  }),
);
export const amendment = named(
  "Amendment",
  z.strictObject({
    id: z.string(),
    number: z.string(),
    mode: z.enum(["terms", "lines"]),
    status: z.enum(["draft", "active"]),
    parentContractId: z.string(),
    contractId: z.string().nullable(),
    accountId: z.string(),
    orderId: z.string(),
    effectiveDate: isoDay,
    ops: z.array(amendmentOp),
    delta: z
      .strictObject({
        currency,
        effectiveDate: isoDay,
        coTermEnd: isoDay.nullable(),
        added: z.array(deltaLine),
        removed: z.array(deltaLine),
        changed: z.array(deltaLine),
        totalMinor: z.number().int(),
      })
      .nullable(),
    rev: z.number().int(),
    createdAt: isoTime,
    updatedAt: isoTime,
    appliedAt: isoTime.nullable(),
  }),
);
export const amendmentPage = page(amendment);
export const amendmentContract = z.strictObject({ amendment, contract });
