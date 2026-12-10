import { ShieldCheck } from "lucide-react";
import type { Contract } from "@/lib/contracts/types";
import { PAD_H, PAD_W, strokesToPath } from "@/lib/contracts/signature-geometry";
import { formatWhen } from "./bubbles";

export function SignaturePanel({ contract }: { contract: Contract }) {
  const s = contract.signature;
  if (!s) return null;
  return (
    <section
      aria-labelledby="sig-h"
      className="rounded-xl border border-border bg-card p-4"
      data-testid="signature-panel"
    >
      <h2
        id="sig-h"
        tabIndex={-1}
        className="flex items-center gap-2 text-base font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ShieldCheck aria-hidden className="size-4" />
        Signature
      </h2>
      {s.mark?.kind === "drawn" ? (
        <svg
          viewBox={`0 0 ${PAD_W} ${PAD_H}`}
          role="img"
          aria-label={`Drawn signature of ${s.name}`}
          data-testid="sig-drawn"
          className="mt-2 w-full rounded-md border border-border bg-white"
        >
          <path
            d={strokesToPath(s.mark.strokes)}
            fill="none"
            stroke="#0f172a"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      ) : (
        <p className="mt-2 rounded-md border border-border bg-muted p-3 font-serif text-2xl italic">
          {s.name}
        </p>
      )}
      <dl className="mt-2 grid gap-1.5 text-sm">
        <div>
          <dt className="text-xs text-muted-foreground">Signed by</dt>
          <dd data-testid="sig-name">{s.name}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Signed at</dt>
          <dd>{formatWhen(s.signedAt)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">Consent</dt>
          <dd>Agreed to sign electronically</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">IP address (fictional)</dt>
          <dd>{s.ipAddress}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">User agent (fictional)</dt>
          <dd>{s.userAgent}</dd>
        </div>
        {s.markHash ? (
          <div>
            <dt className="text-xs text-muted-foreground">Signature SHA-256</dt>
            <dd className="break-all font-mono text-xs" data-testid="sig-mark-hash">
              {s.markHash}
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="text-xs text-muted-foreground">Document SHA-256</dt>
          <dd className="break-all font-mono text-xs" data-testid="sig-hash">
            {s.documentHash}
          </dd>
        </div>
      </dl>
    </section>
  );
}

const LABEL: Record<Contract["audit"][number]["type"], string> = {
  created: "Created",
  version_saved: "Version saved",
  suggestion: "Suggested edit",
  change_resolved: "Change resolved",
  reviewer_invited: "Reviewer invited",
  status_changed: "Status changed",
  signed: "Signed",
  activated: "Activated",
  amendment_applied: "Amendment applied",
  renewed: "Renewed",
};

export function AuditTrail({ contract }: { contract: Contract }) {
  return (
    <section
      aria-labelledby="audit-trail-h"
      className="rounded-xl border border-border bg-card p-4"
      data-testid="audit-trail"
    >
      <h2 id="audit-trail-h" className="text-base font-semibold">
        Audit trail
      </h2>
      <ol className="mt-2 grid gap-2 text-sm">
        {contract.audit.map((a, i) => (
          <li key={i} className="grid gap-0.5">
            <span>
              <span className="font-medium">{LABEL[a.type]}</span>{" "}
              <span className="text-muted-foreground">by {a.actor}</span>
            </span>
            <span className="text-xs text-muted-foreground">{a.detail}</span>
            <span className="text-xs text-muted-foreground">{formatWhen(a.at)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}
