import type { Account } from "@/lib/accounts/schema";

/**
 * The account the visitor is working with. Only an opaque id is kept, in sessionStorage (this tab,
 * no cookies). Falls back to the most recently created account.
 */
const KEY = "q2c-current-account";

export function getStoredAccountId(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setStoredAccountId(id: string | null) {
  try {
    if (id) sessionStorage.setItem(KEY, id);
    else sessionStorage.removeItem(KEY);
  } catch {
    /* storage blocked: selection just will not persist */
  }
}

export function pickCurrent(accounts: Account[]): Account | null {
  if (!accounts.length) return null;
  const stored = getStoredAccountId();
  return accounts.find((a) => a.id === stored) ?? accounts[accounts.length - 1]!;
}
