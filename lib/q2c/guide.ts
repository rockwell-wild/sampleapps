"use client";

import { create } from "zustand";
import type { OrderStage } from "@/lib/orders/stage";

/**
 * What the current page knows about the flow, so the journey bar can show the right step and one
 * next action. Pages publish it; nothing here is persisted or sent anywhere.
 */
interface GuideState {
  orderId: string | null;
  orderNumber: string | null;
  stage: OrderStage | null;
  publish: (g: {
    orderId: string | null;
    orderNumber: string | null;
    stage: OrderStage | null;
  }) => void;
}

export const useGuide = create<GuideState>((set) => ({
  orderId: null,
  orderNumber: null,
  stage: null,
  publish: (g) => set(g),
}));
