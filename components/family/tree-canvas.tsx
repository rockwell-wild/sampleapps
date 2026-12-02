"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minus, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Graph } from "@/lib/family/graph";
import type { TreeLayout } from "@/lib/family/layout";
import {
  CARD_H,
  CARD_INSET_X,
  CARD_INSET_Y,
  CARD_W,
  CELL_H,
  CELL_W,
  PAD,
  cardLines,
  layoutBounds,
} from "@/lib/family/render";
import { displayName, type TreeData } from "@/lib/family/types";

interface View {
  x: number;
  y: number;
  k: number;
}
const MIN_K = 0.2;
const MAX_K = 2.5;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

interface Props {
  data: TreeData;
  graph: Graph;
  layout: TreeLayout;
  focusId: string | null;
  selectedId: string | null;
  collapsed: string[];
  canCollapse: boolean;
  fitKey: string;
  onSelect: (id: string) => void;
  onToggleCollapse: (id: string) => void;
  onFocusPerson: (id: string) => void;
}

export function TreeCanvas({
  data,
  graph,
  layout,
  focusId,
  selectedId,
  collapsed,
  canCollapse,
  fitKey,
  onSelect,
  onToggleCollapse,
  onFocusPerson,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 520 });
  const [view, setView] = useState<View>({ x: 0, y: 0, k: 1 });
  const viewRef = useRef(view);
  useEffect(() => {
    viewRef.current = view;
  }, [view]);
  const dragged = useRef(false);

  const pos = useMemo(() => new Map(layout.nodes.map((n) => [n.id, n])), [layout]);
  const bounds = layoutBounds(layout);
  const activeId =
    selectedId && pos.has(selectedId)
      ? selectedId
      : focusId && pos.has(focusId)
        ? focusId
        : (layout.nodes[0]?.id ?? null);

  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(
      ([e]) =>
        e &&
        setSize({ w: Math.max(200, e.contentRect.width), h: Math.max(200, e.contentRect.height) }),
    );
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const centerOn = useCallback(
    (id: string, k: number) => {
      const n = pos.get(id);
      if (!n) return;
      const cx = PAD + n.left * CELL_W + CELL_W;
      const cy = PAD + n.top * CELL_H + CELL_H;
      setView({ k, x: size.w / 2 - cx * k, y: size.h / 2 - cy * k });
    },
    [pos, size.w, size.h],
  );

  const fit = useCallback(() => {
    if (!layout.nodes.length) return setView({ x: 0, y: 0, k: 1 });
    const k = Math.min(size.w / bounds.width, size.h / bounds.height, 1);
    // Very large trees would become unreadable when fitted; show the focus person at a readable size instead.
    if (k < 0.45 && focusId && pos.has(focusId)) return centerOn(focusId, 0.8);
    setView({ k, x: (size.w - bounds.width * k) / 2, y: (size.h - bounds.height * k) / 2 });
  }, [layout.nodes.length, size.w, size.h, bounds.width, bounds.height, focusId, pos, centerOn]);

  // Re-fit only when the shape of what is shown changes (focus, mode, collapse), not on every edit.
  const lastFit = useRef("");
  useEffect(() => {
    if (lastFit.current === fitKey) return;
    lastFit.current = fitKey;
    fit();
  }, [fitKey, fit]);

  const zoomAt = useCallback(
    (factor: number, cx = size.w / 2, cy = size.h / 2) => {
      setView((v) => {
        const k = clamp(v.k * factor, MIN_K, MAX_K);
        const f = k / v.k;
        return { k, x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f };
      });
    },
    [size.w, size.h],
  );

  // Wheel zoom needs a non-passive listener so the page does not scroll at the same time.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const r = el.getBoundingClientRect();
      zoomAt(Math.exp(-e.deltaY * 0.0015), e.clientX - r.left, e.clientY - r.top);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  /* Pointer pan (one pointer) and pinch zoom (two pointers). */
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const gesture = useRef<{ startX: number; startY: number; view: View; dist: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    dragged.current = false;
    const pts = [...pointers.current.values()];
    gesture.current = {
      startX: e.clientX,
      startY: e.clientY,
      view: viewRef.current,
      dist: pts.length === 2 ? Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y) : 0,
    };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    if (!pointers.current.has(e.pointerId) || !gesture.current) return;
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...pointers.current.values()];
    const g = gesture.current;
    if (pts.length === 2 && g.dist > 0) {
      const d = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      const r = box.current!.getBoundingClientRect();
      const mx = (pts[0]!.x + pts[1]!.x) / 2 - r.left;
      const my = (pts[0]!.y + pts[1]!.y) / 2 - r.top;
      const k = clamp(g.view.k * (d / g.dist), MIN_K, MAX_K);
      const f = k / g.view.k;
      dragged.current = true;
      setView({ k, x: mx - (mx - g.view.x) * f, y: my - (my - g.view.y) * f });
      return;
    }
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (!dragged.current && Math.hypot(dx, dy) < 5) return;
    if (!dragged.current) (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    dragged.current = true;
    setView({ ...g.view, x: g.view.x + dx, y: g.view.y + dy });
  };
  const onPointerUp = (e: React.PointerEvent) => {
    pointers.current.delete(e.pointerId);
    gesture.current = null;
    // Let the click handler see the flag, then reset.
    setTimeout(() => (dragged.current = false), 0);
  };

  const ensureVisible = (id: string) => {
    const n = pos.get(id);
    if (!n) return;
    const v = viewRef.current;
    const x = (PAD + n.left * CELL_W) * v.k + v.x;
    const y = (PAD + n.top * CELL_H) * v.k + v.y;
    const w = 2 * CELL_W * v.k;
    const h = 2 * CELL_H * v.k;
    let dx = 0;
    let dy = 0;
    if (x < 8) dx = 8 - x;
    else if (x + w > size.w - 8) dx = size.w - 8 - (x + w);
    if (y < 8) dy = 8 - y;
    else if (y + h > size.h - 8) dy = size.h - 8 - (y + h);
    if (dx || dy) setView({ ...v, x: v.x + dx, y: v.y + dy });
  };

  const moveFocus = (fromId: string, dir: "left" | "right" | "up" | "down") => {
    const from = pos.get(fromId)!;
    let best: { id: string; score: number } | null = null;
    for (const n of layout.nodes) {
      if (n.id === fromId) continue;
      const dx = n.left - from.left;
      const dy = n.top - from.top;
      const along = dir === "left" ? -dx : dir === "right" ? dx : dir === "up" ? -dy : dy;
      if (along <= 0) continue;
      const across = dir === "left" || dir === "right" ? Math.abs(dy) : Math.abs(dx);
      const score = along + across * 2.5;
      if (!best || score < best.score) best = { id: n.id, score };
    }
    if (best) {
      document.getElementById(`card-${best.id}`)?.focus();
      ensureVisible(best.id);
    }
  };

  const onCardKey = (e: React.KeyboardEvent, id: string) => {
    const dir = (
      { ArrowLeft: "left", ArrowRight: "right", ArrowUp: "up", ArrowDown: "down" } as const
    )[e.key as "ArrowLeft"];
    if (dir) {
      e.preventDefault();
      e.stopPropagation();
      moveFocus(id, dir);
    } else if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      onSelect(id);
    } else if (e.key.toLowerCase() === "f") {
      e.preventDefault();
      onFocusPerson(id);
    } else if (
      e.key.toLowerCase() === "c" &&
      canCollapse &&
      (graph.children.get(id)?.length ?? 0) > 0
    ) {
      e.preventDefault();
      onToggleCollapse(id);
    }
  };

  const onBoxKey = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget) return;
    const step = 60;
    const v = viewRef.current;
    if (e.key === "ArrowLeft") setView({ ...v, x: v.x + step });
    else if (e.key === "ArrowRight") setView({ ...v, x: v.x - step });
    else if (e.key === "ArrowUp") setView({ ...v, y: v.y + step });
    else if (e.key === "ArrowDown") setView({ ...v, y: v.y - step });
    else if (e.key === "+" || e.key === "=") zoomAt(1.2);
    else if (e.key === "-" || e.key === "_") zoomAt(1 / 1.2);
    else if (e.key === "0") fit();
    else return;
    e.preventDefault();
  };

  return (
    <div
      className="relative h-full min-h-[24rem] overflow-hidden rounded-lg border border-border bg-card"
      data-testid="tree-canvas-wrap"
    >
      <div
        ref={box}
        tabIndex={0}
        role="group"
        aria-label="Family tree. Use the arrow keys to pan, plus and minus to zoom, 0 to fit. Tab into the tree to move between people."
        className="h-full w-full cursor-grab touch-none select-none active:cursor-grabbing"
        onKeyDown={onBoxKey}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <svg
          width={size.w}
          height={size.h}
          role="presentation"
          data-testid="tree-svg"
          data-people={layout.nodes.length}
          data-engine={layout.engine}
        >
          <g
            transform={`translate(${view.x} ${view.y}) scale(${view.k})`}
            data-testid="tree-viewport"
            data-scale={view.k.toFixed(3)}
          >
            <g
              transform={`translate(${PAD} ${PAD})`}
              stroke="var(--muted-foreground)"
              strokeWidth={1.5}
              fill="none"
              aria-hidden="true"
            >
              {layout.connectors.map((c, i) => (
                <line
                  key={i}
                  x1={c[0] * CELL_W}
                  y1={c[1] * CELL_H}
                  x2={c[2] * CELL_W}
                  y2={c[3] * CELL_H}
                />
              ))}
            </g>
            <g transform={`translate(${PAD} ${PAD})`}>
              {layout.nodes.map((n) => {
                const l = cardLines(data, n.id);
                const person = data.people[n.id]!;
                const x = n.left * CELL_W + CARD_INSET_X;
                const y = n.top * CELL_H + CARD_INSET_Y;
                const isFocus = n.id === focusId;
                const isSel = n.id === selectedId;
                const hasKids = (graph.children.get(n.id)?.length ?? 0) > 0;
                const isCollapsed = collapsed.includes(n.id);
                const tx = person.photo ? x + 46 : x + 12;
                return (
                  <g key={n.id} data-person-id={n.id}>
                    <g
                      id={`card-${n.id}`}
                      role="button"
                      tabIndex={n.id === activeId ? 0 : -1}
                      aria-label={`${displayName(person)}${l.life ? `, ${l.life}` : ""}${isFocus ? ", tree is centered on this person" : ""}${isSel ? ", selected" : ""}`}
                      aria-pressed={isSel}
                      className="cursor-pointer outline-none [&:focus-visible>rect]:stroke-[var(--ring)] [&:focus-visible>rect]:[stroke-width:4]"
                      onClick={() => !dragged.current && onSelect(n.id)}
                      onDoubleClick={() => !dragged.current && onFocusPerson(n.id)}
                      onKeyDown={(e) => onCardKey(e, n.id)}
                      onFocus={() => ensureVisible(n.id)}
                    >
                      <rect
                        x={x}
                        y={y}
                        width={CARD_W}
                        height={CARD_H}
                        rx={8}
                        fill={isSel ? "var(--muted)" : "var(--card)"}
                        stroke={isFocus ? "var(--link)" : "var(--muted-foreground)"}
                        strokeWidth={isFocus || isSel ? 3 : 1.5}
                        strokeDasharray={isSel && !isFocus ? "6 3" : undefined}
                      />
                      {person.photo ? (
                        <image
                          href={person.photo}
                          x={x + 8}
                          y={y + 8}
                          width={32}
                          height={32}
                          preserveAspectRatio="xMidYMid slice"
                        />
                      ) : null}
                      <text
                        x={tx}
                        y={y + 24}
                        fontSize={14}
                        fontWeight={600}
                        fill="var(--foreground)"
                      >
                        {l.name}
                      </text>
                      {l.sub ? (
                        <text x={tx} y={y + 42} fontSize={13} fill="var(--foreground)">
                          {l.sub}
                        </text>
                      ) : null}
                      {l.life ? (
                        <text
                          x={x + 12}
                          y={y + CARD_H - 18}
                          fontSize={12}
                          fill="var(--muted-foreground)"
                        >
                          {l.life}
                        </text>
                      ) : null}
                    </g>
                    {canCollapse && hasKids ? (
                      <g
                        role="button"
                        tabIndex={-1}
                        aria-label={`${isCollapsed ? "Expand" : "Collapse"} descendants of ${displayName(person)}`}
                        aria-expanded={!isCollapsed}
                        className="cursor-pointer outline-none [&:focus-visible>circle]:stroke-[var(--ring)] [&:focus-visible>circle]:[stroke-width:3]"
                        onClick={(e) => {
                          e.stopPropagation();
                          onToggleCollapse(n.id);
                        }}
                        onPointerDown={(e) => e.stopPropagation()}
                        data-testid={`collapse-${n.id}`}
                      >
                        <circle
                          cx={x + CARD_W / 2}
                          cy={y + CARD_H}
                          r={12}
                          fill="var(--card)"
                          stroke="var(--muted-foreground)"
                          strokeWidth={1.5}
                        />
                        <text
                          x={x + CARD_W / 2}
                          y={y + CARD_H + 4}
                          textAnchor="middle"
                          fontSize={isCollapsed && n.hiddenChildren > 9 ? 9 : 12}
                          fontWeight={700}
                          fill="var(--foreground)"
                        >
                          {isCollapsed ? `+${n.hiddenChildren || ""}` : "−"}
                        </text>
                      </g>
                    ) : null}
                  </g>
                );
              })}
            </g>
          </g>
        </svg>
      </div>
      <div className="absolute right-3 top-3 flex flex-col gap-1.5">
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Zoom in"
          onClick={() => zoomAt(1.25)}
          className="w-8 px-0"
        >
          <Plus className="size-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Zoom out"
          onClick={() => zoomAt(1 / 1.25)}
          className="w-8 px-0"
        >
          <Minus className="size-4" aria-hidden="true" />
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label="Fit tree to view"
          onClick={fit}
          className="w-8 px-0"
        >
          <Maximize2 className="size-4" aria-hidden="true" />
        </Button>
      </div>
      {!layout.nodes.length ? (
        <p className="pointer-events-none absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-muted-foreground">
          No one here yet. Use &quot;Add person&quot; to start your tree.
        </p>
      ) : null}
    </div>
  );
}
