export type Dock = "bottom" | "right";

export const MIN_PANEL = 160;
export const DEFAULT_SIZE = { bottom: 320, right: 440 } as const;

/** Keeps the panel usable: at least MIN_PANEL, at most 70% of the viewport along its docked axis. */
export function clampSize(dock: Dock, size: number, viewport: { w: number; h: number }): number {
  const max = Math.max(MIN_PANEL, Math.floor((dock === "bottom" ? viewport.h : viewport.w) * 0.7));
  if (!Number.isFinite(size)) return Math.min(DEFAULT_SIZE[dock], max);
  return Math.min(Math.max(Math.round(size), MIN_PANEL), max);
}

export const maxSize = (dock: Dock, viewport: { w: number; h: number }) =>
  clampSize(dock, 1e9, viewport);

/** Size after a keyboard action on the resize handle. */
export function resizeByKey(
  dock: Dock,
  size: number,
  key: string,
  shift: boolean,
  viewport: { w: number; h: number },
): number | null {
  const step = shift ? 96 : 24;
  // The panel grows away from its docked edge: up for a bottom dock, left for a right dock.
  const grow = dock === "bottom" ? "ArrowUp" : "ArrowLeft";
  const shrink = dock === "bottom" ? "ArrowDown" : "ArrowRight";
  if (key === grow) return clampSize(dock, size + step, viewport);
  if (key === shrink) return clampSize(dock, size - step, viewport);
  if (key === "Home") return MIN_PANEL;
  if (key === "End") return maxSize(dock, viewport);
  return null;
}

/** Size while dragging: the distance from the pointer to the docked edge. */
export function sizeFromPointer(
  dock: Dock,
  pointer: { x: number; y: number },
  viewport: { w: number; h: number },
): number {
  return clampSize(
    dock,
    dock === "bottom" ? viewport.h - pointer.y : viewport.w - pointer.x,
    viewport,
  );
}
