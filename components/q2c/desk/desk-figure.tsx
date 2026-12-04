import type { DeskVisual } from "@/lib/desk/order-visual";
import { DeskStatic } from "./desk-static";

/** The configured desk as a picture with its description. Plain SVG, so it prints and needs no WebGL. */
export function DeskFigure({ visual, className }: { visual: DeskVisual; className?: string }) {
  return (
    <figure className={className} data-testid="desk-figure">
      <div className="h-56 w-full overflow-hidden rounded-xl border border-border bg-muted print:h-48">
        <DeskStatic model={visual.model} />
      </div>
      <figcaption className="mt-2 text-xs text-muted-foreground">
        {visual.qty > 1 ? `${visual.qty} x ` : ""}
        {visual.model.description}
      </figcaption>
    </figure>
  );
}
