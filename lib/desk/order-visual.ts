import type { OrderLine } from "@/lib/orders/types";
import { buildDesk, type DeskModel } from "./model";

export interface DeskVisual {
  lineId: string;
  qty: number;
  model: DeskModel;
}

/**
 * The picture of each configured desk on an order, derived from the lines themselves (never stored),
 * so it cannot drift from what is priced. A chair or desk mat on the same order is shown with the
 * desk. The backboard light is shown on, as the buyer would see it switched on.
 */
export function deskVisuals(lines: OrderLine[]): DeskVisual[] {
  const chair = lines.find((l) => l.productId === "altis-chair");
  const mat = lines.some((l) => l.productId === "altis-desk-mat");
  return lines
    .filter((l) => l.productId === "altis-desk")
    .map((l) => ({
      lineId: l.id,
      qty: l.qty,
      model: buildDesk(l.selection ?? {}, {
        lightOn: true,
        extras: { chair: chair ? (chair.selection?.color?.[0] ?? "black") : null, mat },
      }),
    }));
}
