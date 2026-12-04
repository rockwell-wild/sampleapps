import { Fragment } from "react";
import type { DeskModel } from "@/lib/desk/model";

const PX = 100; // pixels per metre
const FLOOR = 1.55; // top of the viewBox in metres

/**
 * Static front elevation rendered from the same parts list as the 3D scene.
 * Used while the 3D bundle loads, with no WebGL, and under reduced motion.
 */
export function DeskStatic({ model }: { model: DeskModel }) {
  const W = 2.4;
  const parts = [...model.parts].sort((a, b) => a.position[2] - b.position[2]); // back to front
  const bar = model.parts.find((p) => p.id === "light-bar");
  const glow =
    bar && model.light?.on ? (
      <>
        <defs>
          <linearGradient id="desk-glow" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={model.light.color} stopOpacity="0.75" />
            <stop offset="1" stopColor={model.light.color} stopOpacity="0" />
          </linearGradient>
        </defs>
        <rect
          data-testid="desk-glow"
          x={(bar.position[0] - bar.size[0] / 2) * PX}
          y={(FLOOR - bar.position[1]) * PX}
          width={bar.size[0] * PX}
          height={(bar.position[1] - model.heightM) * PX}
          fill="url(#desk-glow)"
        />
      </>
    ) : null;
  return (
    <svg
      viewBox={`${(-W / 2) * PX} 0 ${W * PX} ${FLOOR * PX + 12}`}
      className="h-full w-full"
      aria-hidden="true"
      focusable="false"
      data-testid="desk-static"
    >
      <rect x={(-W / 2) * PX} y={FLOOR * PX} width={W * PX} height={12} fill="var(--muted)" />
      {parts.map((p) => {
        const w = p.kind === "box" ? p.size[0] : p.size[0] * 2;
        const h = p.size[1];
        const x = (p.position[0] - w / 2) * PX;
        const y = (FLOOR - (p.position[1] + h / 2)) * PX;
        return (
          <Fragment key={p.id}>
            <rect
              x={x}
              y={y}
              width={w * PX}
              height={h * PX}
              fill={p.color}
              stroke="rgba(0,0,0,0.35)"
              strokeWidth={1}
              rx={p.kind === "cylinder" ? 2 : 1}
            />
            {p.id === "backboard" ? glow : null}
          </Fragment>
        );
      })}
    </svg>
  );
}
