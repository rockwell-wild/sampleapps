/**
 * Clause library. Each clause is plain text with {{variables}} filled from the order and account.
 * Variables are resolved strictly: an unknown or empty variable is an error, never silently blank.
 */

export interface Clause {
  id: string;
  title: string;
  /** Paragraphs; each may contain {{variables}}. */
  body: string[];
}

export const PROVIDER_NAME = "Sample Provider, Inc.";

export const GOVERNING_LAW_PLACEHOLDER = "[governing law and venue to be agreed by the parties]";

export const MSA_CLAUSES: Clause[] = [
  {
    id: "services",
    title: "Services and Order Forms",
    body: [
      '{{providerName}} ("Provider") will provide the products and services described in each order form signed by both parties (each, an "Order Form"). Each Order Form is governed by this Agreement.',
    ],
  },
  {
    id: "term",
    title: "Term",
    body: [
      "This Agreement begins on {{effectiveDate}} and continues for {{termLength}}, unless terminated earlier in accordance with this Agreement.",
    ],
  },
  {
    id: "fees",
    title: "Fees and Payment",
    body: [
      '{{customerName}} ("Customer") will pay the fees set out in each Order Form in {{currency}}. Invoices are payable {{paymentTerms}} from the invoice date.',
      "Fees are non-cancellable and non-refundable except as expressly stated in this Agreement.",
      "{{usageTerms}}",
    ],
  },
  {
    id: "confidentiality",
    title: "Confidentiality",
    body: [
      "Each party will protect the other party's non-public information with at least the care it uses for its own, and will use it only to perform or receive the services.",
    ],
  },
  {
    id: "warranty",
    title: "Warranties and Disclaimer",
    body: [
      'Provider will perform the services in a professional manner. Except as stated in this Agreement, the services are provided "as is" and all other warranties are disclaimed.',
    ],
  },
  {
    id: "liability",
    title: "Limitation of Liability",
    body: [
      "{{liabilityCap}} Neither party is liable for indirect, incidental or consequential damages.",
    ],
  },
  {
    id: "governing-law",
    title: "Governing Law",
    body: ["This Agreement is governed by the laws of {{governingLaw}}."],
  },
  {
    id: "general",
    title: "General",
    body: [
      "This Agreement and the Order Forms are the entire agreement of the parties on their subject matter and may be amended only in a writing signed by both parties.",
    ],
  },
];

export class UnresolvedVariableError extends Error {
  constructor(public readonly names: string[]) {
    super(`Unresolved template variables: ${names.join(", ")}`);
    this.name = "UnresolvedVariableError";
  }
}

const VAR = /\{\{\s*([a-zA-Z][a-zA-Z0-9]*)\s*\}\}/g;

export function fillTemplate(text: string, vars: Record<string, string>): string {
  const missing = new Set<string>();
  const out = text.replace(VAR, (_m, name: string) => {
    const v = vars[name];
    if (v === undefined || v === "") {
      missing.add(name);
      return "";
    }
    return v;
  });
  if (missing.size) throw new UnresolvedVariableError([...missing].sort());
  return out;
}

export function variablesIn(text: string): string[] {
  return [...text.matchAll(VAR)].map((m) => m[1]!);
}
