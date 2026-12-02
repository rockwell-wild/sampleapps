/**
 * Central rate-limit policies. Defaults match the agreed plan; override per-deploy via env
 * only where noted. Windows are sliding.
 */
export interface Policy {
  limit: number;
  windowSeconds: number;
}

export const POLICIES = {
  /** Any /api/* request, per client IP. */
  apiIp: { limit: 120, windowSeconds: 60 },
  /** Any /api/* request, per session. */
  apiSession: { limit: 60, windowSeconds: 60 },
  /** Mutating requests (POST/PATCH/PUT/DELETE), per session. */
  apiWriteSession: { limit: 30, windowSeconds: 60 },
  /** Minting new anonymous sessions, per IP. */
  sessionCreateIp: { limit: 10, windowSeconds: 3600 },
  /** Chatbot, per IP. */
  chatIpHour: { limit: 10, windowSeconds: 3600 },
  chatIpDay: { limit: 40, windowSeconds: 86400 },
  /** Chatbot, per session, per 24h. */
  chatSessionDay: { limit: 30, windowSeconds: 86400 },
} as const satisfies Record<string, Policy>;

export type PolicyName = keyof typeof POLICIES;

export const BODY_LIMITS = {
  default: 64 * 1024,
  document: 256 * 1024,
  chat: 8 * 1024,
} as const;
