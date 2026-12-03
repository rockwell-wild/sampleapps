export type BinKind = "account" | "order" | "contract";

export interface BinItem {
  kind: BinKind;
  id: string;
  label: string;
  detail: string;
  deletedAt: string;
  /** Present when the record was removed together with another one. */
  via: { kind: BinKind; id: string; label: string } | null;
}
