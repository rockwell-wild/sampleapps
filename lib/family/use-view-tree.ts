"use client";

import { useMemo } from "react";
import { redactLiving } from "./privacy";
import { useFamily } from "./store";
import type { TreeData } from "./types";

/** The tree as it may be shown or shared: living people carry no dates, places, notes, photo or log. */
export function useViewTree(): TreeData {
  const tree = useFamily((s) => s.tree);
  return useMemo(() => redactLiving(tree), [tree]);
}
