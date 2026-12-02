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
          <rect
            key={p.id}
            x={x}
            y={y}
            width={w * PX}
            height={h * PX}
            fill={p.color}
            stroke="rgba(0,0,0,0.35)"
            strokeWidth={1}
            rx={p.kind === "cylinder" ? 2 : 1}
          />
        );
      })}
    </svg>
  );
}
