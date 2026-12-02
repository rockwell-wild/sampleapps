import type { Diagram, DiagramNode } from "@/lib/about/content";

const FILL: Record<DiagramNode["kind"], string> = {
  client: "var(--card)",
  server: "var(--muted)",
  store: "var(--card)",
  external: "var(--card)",
};
const DASH: Record<DiagramNode["kind"], string | undefined> = {
  client: undefined,
  server: undefined,
  store: "2 0",
  external: "6 3",
};

function anchor(a: DiagramNode, b: DiagramNode) {
  const ax = a.x + a.w / 2;
  const ay = a.y + a.h / 2;
  const bx = b.x + b.w / 2;
  const by = b.y + b.h / 2;
  const horizontal = Math.abs(bx - ax) * 0.5 > Math.abs(by - ay);
  if (horizontal)
    return { x1: bx > ax ? a.x + a.w : a.x, y1: ay, x2: bx > ax ? b.x : b.x + b.w, y2: by };
  return { x1: ax, y1: by > ay ? a.y + a.h : a.y, x2: bx, y2: by > ay ? b.y : b.y + b.h };
}

/** Pure SVG architecture diagram. Rendered on the server, themed with CSS variables, with a text equivalent. */
export function ArchitectureDiagram({ diagram }: { diagram: Diagram }) {
  const byId = new Map(diagram.nodes.map((n) => [n.id, n]));
  const id = `arrow-${diagram.title.replace(/\W+/g, "")}`;
  return (
    <figure className="flex flex-col gap-3">
      <svg
        viewBox={`0 0 ${diagram.width} ${diagram.height}`}
        role="img"
        aria-labelledby={`${id}-t`}
        className="h-auto w-full"
      >
        <title id={`${id}-t`}>{diagram.title}</title>
        <defs>
          <marker
            id={id}
            viewBox="0 0 10 10"
            refX="9"
            refY="5"
            markerWidth="7"
            markerHeight="7"
            orient="auto-start-reverse"
          >
            <path d="M0 0 L10 5 L0 10 z" fill="var(--muted-foreground)" />
          </marker>
        </defs>
        {diagram.edges.map((e, i) => {
          const a = byId.get(e.from)!;
          const b = byId.get(e.to)!;
          const p = anchor(a, b);
          return (
            <g key={i}>
              <line
                x1={p.x1}
                y1={p.y1}
                x2={p.x2}
                y2={p.y2}
                stroke="var(--muted-foreground)"
                strokeWidth={1.5}
                strokeDasharray={e.dashed ? "5 4" : undefined}
                markerEnd={`url(#${id})`}
              />
              {e.label ? (
                <text
                  x={(p.x1 + p.x2) / 2}
                  y={(p.y1 + p.y2) / 2 - 6}
                  textAnchor="middle"
                  fontSize={11}
                  fill="var(--muted-foreground)"
                >
                  {e.label}
                </text>
              ) : null}
            </g>
          );
        })}
        {diagram.nodes.map((n) => (
          <g key={n.id}>
            <rect
              x={n.x}
              y={n.y}
              width={n.w}
              height={n.h}
              rx={8}
              fill={FILL[n.kind]}
              stroke="var(--foreground)"
              strokeWidth={1.25}
              strokeDasharray={DASH[n.kind]}
            />
            <text
              x={n.x + n.w / 2}
              y={n.y + 23}
              textAnchor="middle"
              fontSize={13}
              fontWeight={600}
              fill="var(--foreground)"
            >
              {n.label}
            </text>
            {n.sub ? (
              <text
                x={n.x + n.w / 2}
                y={n.y + 41}
                textAnchor="middle"
                fontSize={10.5}
                fill="var(--muted-foreground)"
              >
                {n.sub}
              </text>
            ) : null}
          </g>
        ))}
      </svg>
      <figcaption className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">In words: </span>
        {diagram.edges
          .map(
            (e) =>
              `${byId.get(e.from)!.label} to ${byId.get(e.to)!.label}${e.label ? ` (${e.label})` : ""}${e.dashed ? " [optional or no user data]" : ""}`,
          )
          .join("; ")}
        .
      </figcaption>
    </figure>
  );
}
