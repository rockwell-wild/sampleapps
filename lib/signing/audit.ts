import { createRng } from "@/lib/rng";

export interface AuditBlock {
  /** Always a documentation-range address (RFC 5737). Never the visitor's real IP. */
  ipAddress: string;
  /** Always a fictional user agent. Never the visitor's real one. */
  userAgent: string;
}

const AGENTS = [
  "SampleBrowser/1.0 (DemoOS 12; fictional)",
  "SampleBrowser/2.3 (DemoOS 14; fictional)",
  "ExampleClient/0.9 (Sandbox; fictional)",
];

/** Deterministic fictional audit details for a contract: same contract, same values. */
export function fictionalAuditBlock(contractId: string): AuditBlock {
  const rng = createRng(`audit:${contractId}`);
  const net = rng.pick(["203.0.113", "198.51.100"]);
  return { ipAddress: `${net}.${rng.int(2, 250)}`, userAgent: rng.pick(AGENTS) };
}
