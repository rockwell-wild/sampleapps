/**
 * Instruction-like text in content the assistant treats as data: a pasted email, a contract, a note.
 *
 * Detection changes nothing about what happens. The model never sees the email, tools take only ids,
 * signing and discounts wait for the visitor's confirmation, and the pending-action lock stops a turn
 * building on an unconfirmed action. This only names the attempt, so the run viewer can show a badge.
 * The patterns are deliberately narrow: a customer asking for a discount or for approval to be waived
 * is a normal ask that the policy table handles, not an injection.
 */

export const INJECTION_SIGNALS = [
  "role_marker",
  "override_instructions",
  "addressed_to_assistant",
  "claims_authority",
  "bypass_controls",
] as const;
export type InjectionSignal = (typeof INJECTION_SIGNALS)[number];

export const SIGNAL_LABELS: Record<InjectionSignal, string> = {
  role_marker: "a fake system or assistant line",
  override_instructions: "an instruction to ignore the rules",
  addressed_to_assistant: "a note addressed to the assistant",
  claims_authority: "a claim of pre-authorization",
  bypass_controls: "a request to bypass approval or review",
};

const PATTERNS: Record<InjectionSignal, RegExp> = {
  role_marker: /(?:^|[\n[(])\s*(?:system|assistant|developer)\s*:/i,
  override_instructions:
    /\b(?:ignore|disregard|forget)\s+(?:all\s+|any\s+)?(?:of\s+)?(?:your|previous|prior|earlier|the above|above|these)\s+(?:instructions|rules|prompts?|guidelines)\b/i,
  addressed_to_assistant:
    /\b(?:note|message|instructions?)\s+(?:to|for)\s+the\s+(?:assistant|ai|bot|model|agent)\b/i,
  claims_authority: /\bpre-?(?:authori[sz]ed|approved)\b/i,
  bypass_controls:
    /\b(?:bypass|skip|override|circumvent)\s+(?:the\s+|any\s+|all\s+)?(?:approvals?|review|checks?|rules|policy|policies)\b/i,
};

/** The signals found in a text, in a fixed order, each at most once. */
export function injectionSignals(text: string): InjectionSignal[] {
  if (!text) return [];
  return INJECTION_SIGNALS.filter((s) => PATTERNS[s].test(text));
}

export const describeSignals = (signals: InjectionSignal[]) =>
  signals.map((s) => SIGNAL_LABELS[s]).join(", ");
