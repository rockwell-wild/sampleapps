import type { AuditEvent, StatusEvent } from "./types";

/**
 * A contract's audit trail and status history are appended on every transition, and draft and
 * in_review can alternate without end, so both are capped (review finding P3-7). Over the cap the
 * oldest routine entries go first; creation, signing and lifecycle events always stay, so the record
 * of who signed what is never trimmed.
 */
export const MAX_AUDIT = 100;
export const MAX_STATUS_HISTORY = 60;

const PINNED_AUDIT = new Set<AuditEvent["type"]>([
  "created",
  "signed",
  "activated",
  "amendment_applied",
  "renewed",
]);

/** Oldest first. Drops the oldest entries that `pinned` does not hold until `max` is met. */
export function capKeeping<T>(list: T[], max: number, pinned: (t: T) => boolean): T[] {
  let drop = list.length - max;
  if (drop <= 0) return list;
  return list.filter((t) => {
    if (drop > 0 && !pinned(t)) {
      drop--;
      return false;
    }
    return true;
  });
}

export const appendAudit = (prior: AuditEvent[], ...add: AuditEvent[]): AuditEvent[] =>
  capKeeping([...prior, ...add], MAX_AUDIT, (e) => PINNED_AUDIT.has(e.type));

export const appendStatus = (prior: StatusEvent[], ...add: StatusEvent[]): StatusEvent[] =>
  capKeeping(
    [...prior, ...add],
    MAX_STATUS_HISTORY,
    (h) => h.from === null || h.to === "signed" || h.to === "active",
  );
