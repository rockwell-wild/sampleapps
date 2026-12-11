import { PROVIDER_NAME } from "@/lib/contracts/clauses";

/**
 * The fictional seller on every customer-facing document (quote, proposal, contract). One source,
 * so the party named on the quote is the party named in the agreement.
 */
export const SELLER = {
  name: PROVIDER_NAME,
  /** Two letters for the letterhead mark. */
  mark: "SP",
  lines: ["100 Example Way", "Sampleton, EX 00000"],
  email: "sales@provider.example",
} as const;
