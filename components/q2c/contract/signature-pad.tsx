"use client";

import { useCallback, useEffect, useRef } from "react";
import { Eraser, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  MAX_POINTS,
  MAX_STROKES,
  PAD_H,
  PAD_W,
  type Strokes,
} from "@/lib/contracts/signature-geometry";

/**
 * Pointer-based drawing pad (mouse, touch, pen). Stores vector strokes in a fixed logical box, so the
 * result is small and is never an uploaded image. Keyboard users sign by typing instead (see SignDialog).
 */
export function SignaturePad({
  value,
  onChange,
  labelledBy,
}: {
  value: Strokes;
  onChange: (s: Strokes) => void;
  labelledBy: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const strokes = useRef<Strokes>(value);

  const paint = useCallback((list: Strokes) => {
    const el = canvas.current;
    const ctx = el?.getContext("2d");
    if (!el || !ctx) return;
    ctx.clearRect(0, 0, PAD_W, PAD_H);
    ctx.strokeStyle = "#0f172a";
    ctx.fillStyle = "#0f172a";
    ctx.lineWidth = 2.5;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    for (const s of list) {
      const first = s[0];
      if (!first) continue;
      if (s.length === 1) {
        ctx.beginPath();
        ctx.arc(first[0], first[1], 1.25, 0, Math.PI * 2);
        ctx.fill();
        continue;
      }
      ctx.beginPath();
      ctx.moveTo(first[0], first[1]);
      for (const [x, y] of s.slice(1)) ctx.lineTo(x, y);
      ctx.stroke();
    }
  }, []);

  useEffect(() => {
    strokes.current = value;
    paint(value);
  }, [value, paint]);

  const point = (e: React.PointerEvent<HTMLCanvasElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    const x = Math.round(((e.clientX - r.left) / r.width) * PAD_W);
    const y = Math.round(((e.clientY - r.top) / r.height) * PAD_H);
    return [Math.min(PAD_W, Math.max(0, x)), Math.min(PAD_H, Math.max(0, y))];
  };
  const total = (l: Strokes) => l.reduce((n, s) => n + s.length, 0);

  function down(e: React.PointerEvent<HTMLCanvasElement>) {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    const cur = strokes.current;
    if (cur.length >= MAX_STROKES || total(cur) >= MAX_POINTS) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    onChange([...cur, [point(e)]]);
  }
  function move(e: React.PointerEvent<HTMLCanvasElement>) {
    if (!drawing.current) return;
    const cur = strokes.current;
    const last = cur[cur.length - 1];
    if (!last || total(cur) >= MAX_POINTS) return;
    const p = point(e);
    const prev = last[last.length - 1]!;
    if (Math.abs(p[0] - prev[0]) + Math.abs(p[1] - prev[1]) < 2) return;
    onChange([...cur.slice(0, -1), [...last, p]]);
  }
  function up() {
    drawing.current = false;
  }

  return (
    <div>
      <canvas
        ref={canvas}
        width={PAD_W}
        height={PAD_H}
        role="img"
        aria-labelledby={labelledBy}
        data-testid="signature-pad"
        data-strokes={value.length}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        className="block w-full cursor-crosshair touch-none rounded-md border border-border bg-white"
        style={{ aspectRatio: `${PAD_W} / ${PAD_H}` }}
      />
      <div className="mt-2 flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">
          {value.length ? "Looks good? Sign again to replace it." : "Draw your signature above."}
        </p>
        <div className="flex gap-1">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!value.length}
            onClick={() => onChange(value.slice(0, -1))}
          >
            <Undo2 aria-hidden className="size-4" /> Undo
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={!value.length}
            onClick={() => onChange([])}
          >
            <Eraser aria-hidden className="size-4" /> Clear
          </Button>
        </div>
      </div>
    </div>
  );
}
