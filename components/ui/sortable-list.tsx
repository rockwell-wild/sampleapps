"use client";

import { useRef, useState } from "react";
import { ArrowDown, ArrowUp, GripVertical } from "lucide-react";
import { cn } from "@/lib/utils";

/** Moves one item to a new index, returning a new array. Out of range indexes are clamped. */
export function move<T>(list: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= list.length) return [...list];
  const target = Math.max(0, Math.min(list.length - 1, to));
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(target, 0, item!);
  return next;
}

/**
 * A reorderable list. Drag a row by its grip with a mouse or touch pen, or use the Move up and Move
 * down buttons from the keyboard: both do the same reorder, so neither is the only way.
 */
export function SortableList<T>({
  items,
  getKey,
  getLabel,
  onReorder,
  children,
  label,
  className,
  testId,
}: {
  items: readonly T[];
  getKey: (item: T) => string;
  /** Plain name of the item, for the buttons' accessible names. */
  getLabel: (item: T) => string;
  onReorder: (next: T[]) => void;
  children: (item: T, index: number) => React.ReactNode;
  label: string;
  className?: string;
  testId?: string;
}) {
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const rows = useRef(new Map<string, HTMLLIElement>());

  function drop(targetKey: string) {
    if (dragging === null || dragging === targetKey) return;
    const from = items.findIndex((i) => getKey(i) === dragging);
    const to = items.findIndex((i) => getKey(i) === targetKey);
    if (from >= 0 && to >= 0) onReorder(move(items, from, to));
  }

  return (
    <ul aria-label={label} className={cn("grid gap-2", className)} data-testid={testId}>
      {items.map((item, i) => {
        const k = getKey(item);
        return (
          <li
            key={k}
            ref={(el) => {
              if (el) rows.current.set(k, el);
              else rows.current.delete(k);
            }}
            data-sortable-key={k}
            onDragOver={(e) => {
              if (dragging === null) return;
              e.preventDefault();
              setOver(k);
            }}
            onDragLeave={() => setOver((cur) => (cur === k ? null : cur))}
            onDrop={(e) => {
              e.preventDefault();
              drop(k);
              setDragging(null);
              setOver(null);
            }}
            className={cn(
              "flex items-center gap-2 rounded-xl border border-border bg-card p-2 transition-colors",
              dragging === k && "opacity-50",
              over === k && dragging !== k && "border-primary bg-muted",
            )}
          >
            <button
              type="button"
              draggable
              aria-label={`Drag ${getLabel(item)}`}
              data-testid="drag-handle"
              onDragStart={(e) => {
                setDragging(k);
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/plain", k);
                const row = rows.current.get(k);
                if (row) e.dataTransfer.setDragImage(row, 16, 16);
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
              className="cursor-grab touch-none rounded-lg p-1.5 text-muted-foreground hover:bg-muted active:cursor-grabbing"
            >
              <GripVertical aria-hidden className="size-4" />
            </button>
            <div className="min-w-0 flex-1">{children(item, i)}</div>
            <div className="flex shrink-0 gap-1">
              <button
                type="button"
                aria-label={`Move ${getLabel(item)} up`}
                disabled={i === 0}
                onClick={() => onReorder(move(items, i, i - 1))}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
              >
                <ArrowUp aria-hidden className="size-4" />
              </button>
              <button
                type="button"
                aria-label={`Move ${getLabel(item)} down`}
                disabled={i === items.length - 1}
                onClick={() => onReorder(move(items, i, i + 1))}
                className="rounded-lg p-1.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
              >
                <ArrowDown aria-hidden className="size-4" />
              </button>
            </div>
          </li>
        );
      })}
    </ul>
  );
}
