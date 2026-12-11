import type { Account } from "@/lib/accounts/schema";
import { userName } from "@/lib/access/model";
import type { Contract } from "@/lib/contracts/types";
import { SELLER } from "@/lib/q2c/seller";
import { DocLabel, docDate, Letterhead } from "@/components/q2c/doc/letterhead";

/** The letterhead printed above the agreement text. Reference facts only; never prices. */
export function ContractLetterhead({
  contract,
  orderNumber,
}: {
  contract: Contract;
  orderNumber?: string;
}) {
  return (
    <Letterhead
      kind={contract.kind === "amendment" ? "Amendment" : "Agreement"}
      facts={[
        { label: "Contract", value: contract.number },
        ...(orderNumber ? [{ label: "Order form", value: orderNumber }] : []),
        { label: "Effective", value: docDate(contract.effectiveDate) },
        { label: "Version", value: `v${contract.version}` },
      ]}
    />
  );
}

function Party({
  heading,
  signature,
  rows,
}: {
  heading: string;
  signature: React.ReactNode;
  rows: [string, string][];
}) {
  return (
    <div className="break-inside-avoid">
      <DocLabel>{heading}</DocLabel>
      <div className="mt-6 flex min-h-12 items-end border-b border-foreground/70 pb-1">
        {signature}
      </div>
      <dl className="mt-2 grid grid-cols-[4.5rem_1fr] gap-y-1 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

/**
 * The execution block under the agreement. The customer side shows the recorded signature once the
 * contract is signed; until then it is a blank line. The provider side names the contract owner.
 */
export function SignatureBlock({
  contract,
  account,
}: {
  contract: Contract;
  account: Account | null;
}) {
  const s = contract.signature;
  return (
    <section
      aria-labelledby="exec-h"
      data-testid="signature-block"
      className="mt-10 border-t border-border pt-6"
    >
      <h2 id="exec-h" className="font-serif text-lg font-bold">
        Execution
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {contract.kind === "amendment"
          ? "Each party agrees to this Amendment as of the effective date."
          : "Each party agrees to this Agreement and the Order Form above as of the effective date."}
      </p>
      <div className="mt-4 grid gap-8 sm:grid-cols-2">
        <Party
          heading={`For ${SELLER.name}`}
          signature={
            <span className="text-sm text-muted-foreground">
              {s ? "Issued electronically" : "Authorized signatory"}
            </span>
          }
          rows={[
            ["Name", userName(contract.ownerId)],
            ["Title", "Account owner"],
            ["Date", docDate(contract.effectiveDate)],
          ]}
        />
        <Party
          heading={`For ${account?.name ?? "the Customer"}`}
          signature={
            s ? (
              <span className="font-serif text-2xl italic">{s.name}</span>
            ) : (
              <span className="text-sm text-muted-foreground">Awaiting signature</span>
            )
          }
          rows={[
            ["Name", s?.name ?? account?.billingContact.name ?? ""],
            ["Title", "Authorized signatory"],
            ["Date", s ? docDate(s.signedAt) : ""],
          ]}
        />
      </div>
    </section>
  );
}
