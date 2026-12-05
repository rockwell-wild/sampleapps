import { apiFetch } from "@/lib/api/client";
import type { Contract } from "@/lib/contracts/types";

export type ContractRef = Pick<Contract, "id" | "number" | "orderId" | "kind" | "status">;

/**
 * Live contracts, for `isOrderOpen` (lib/orders/lock.ts): screens offer to change an order only when
 * the API would accept the change. A visitor who cannot read contracts gets none; the API still refuses.
 */
export async function loadContractRefs(): Promise<ContractRef[]> {
  try {
    return (await apiFetch<{ data: ContractRef[] }>("/api/v1/contracts")).data;
  } catch {
    return [];
  }
}
