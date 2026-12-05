import type { ChangeMetaMap } from "@/lib/editor/changes";
import type { PMJson } from "@/lib/editor/schema";
import type { SignatureMark } from "@/lib/contracts/signature-mark";

export type ContractStatus = "draft" | "in_review" | "approved" | "signed" | "active";

export interface Reply {
  id: string;
  author: string;
  authorKind: "user" | "assistant";
  createdAt: string;
  body: string;
}

/** A comment thread anchored to a text range by a `comment` mark with the same id. */
export interface CommentThread {
  id: string;
  author: string;
  authorKind: "user" | "assistant";
  createdAt: string;
  body: string;
  resolved: boolean;
  replies: Reply[];
}

export interface VersionMeta {
  n: number;
  createdAt: string;
  author: string;
  note: string;
  pendingChanges: number;
  comments: number;
}

export interface StatusEvent {
  at: string;
  from: ContractStatus | null;
  to: ContractStatus;
  by: string;
}

export interface Signature {
  name: string;
  signedAt: string;
  consent: true;
  /** SHA-256 of the canonical JSON of the final document. */
  documentHash: string;
  /** Fictional documentation-range IP and user agent (never the visitor's). */
  ipAddress: string;
  userAgent: string;
  /** How the signer marked the document. Absent on records from before drawn signatures. */
  mark?: SignatureMark;
  /** SHA-256 of the canonical JSON of a drawn mark. */
  markHash?: string;
}

/** A person invited to review. In-app only: nothing is emailed, the invite is a link plus a preview. */
export interface Reviewer {
  id: string;
  name: string;
  email: string;
  message: string;
  invitedAt: string;
  status: "invited" | "approved";
  approvedAt?: string;
}

export interface AuditEvent {
  at: string;
  type:
    | "created"
    | "version_saved"
    | "suggestion"
    | "change_resolved"
    | "status_changed"
    | "reviewer_invited"
    | "signed"
    | "activated"
    | "amendment_applied"
    | "renewed";
  detail: string;
  actor: string;
}

export interface Contract {
  ownerId?: string;
  id: string;
  number: string;
  orderId: string;
  accountId: string;
  kind: "master" | "amendment";
  /** Date the contract takes effect (ISO). */
  effectiveDate: string;
  parentContractId: string | null;
  amendmentId: string | null;
  /**
   * Master contracts: the order's `rev` when the document was generated. Signing and restoring from
   * the bin refuse when the order has moved since, so a contract always shows its order's deal.
   * Absent on records stored before this field existed.
   */
  orderRev?: number;
  /** Set on a master contract when the renewal of it is signed. It cannot be renewed again. */
  renewedByContractId?: string;
  signature: Signature | null;
  /** People invited to review (optional: older records have none). */
  reviewers?: Reviewer[];
  /** Everything that happened to this contract, oldest first. */
  audit: AuditEvent[];
  status: ContractStatus;
  /** Working document, including pending tracked changes and comment marks. */
  doc: PMJson;
  /** Who made each pending tracked change, and when. */
  changeMeta: ChangeMetaMap;
  comments: Record<string, CommentThread>;
  /** Reply threads on tracked changes, keyed by change id. */
  threads: Record<string, Reply[]>;
  /** Current version number. Snapshots live in separate records. */
  version: number;
  versions: VersionMeta[];
  history: StatusEvent[];
  rev: number;
  createdAt: string;
  updatedAt: string;
}

/** Immutable snapshot of the document at a version. Stored as its own record (size control). */
export interface ContractVersion {
  id: string; // `${contractId}_v${n}`
  contractId: string;
  n: number;
  doc: PMJson;
  createdAt: string;
}

export const MAX_VERSIONS = 20;
export const MAX_DOC_BYTES = 256 * 1024;
