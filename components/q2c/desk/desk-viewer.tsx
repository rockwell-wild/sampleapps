"use client";

import { Component, lazy, Suspense, useMemo, useState, type ReactNode } from "react";
import { Box, Lightbulb } from "lucide-react";
import { Button } from "@/components/ui/button";
import { buildDesk } from "@/lib/desk/model";
import type { Selection } from "@/lib/rules";
import { cn } from "@/lib/utils";
import type { CameraPreset } from "./desk-canvas";
import { DeskStatic } from "./desk-static";
import { usePrefersReducedMotion, useWebGl } from "./use-env";

// The three.js bundle is only fetched when the 3D view is actually shown.
const DeskCanvas = lazy(() => import("./desk-canvas"));

const PRESETS: { id: CameraPreset; label: string }[] = [
  { id: "perspective", label: "Perspective" },
  { id: "front", label: "Front" },
  { id: "side", label: "Side" },
  { id: "top", label: "Top" },
];

class Boundary extends Component<
  { fallback: ReactNode; children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? this.props.fallback : this.props.children;
  }
}

/**
 * Live 3D preview. Falls back to a static SVG when WebGL is unavailable, while the 3D bundle
 * loads, if the 3D scene fails, and by default under prefers-reduced-motion (user can opt in).
 */
export function DeskViewer({ selection }: { selection: Selection }) {
  const [lightOn, setLightOn] = useState(true);
  const model = useMemo(() => buildDesk(selection, { lightOn }), [selection, lightOn]);
  // The canvas animates the light itself, so it gets the unlit model and the target state.
  const sceneModel = useMemo(() => buildDesk(selection, { lightOn: false }), [selection]);
  const webgl = useWebGl();
  const reduced = usePrefersReducedMotion();
  const [optIn, setOptIn] = useState(false);
  const [preset, setPreset] = useState<CameraPreset>("perspective");

  const show3d = webgl && (!reduced || optIn);
  const staticView = <DeskStatic model={model} />;

  return (
    <figure
      className="m-0"
      role="group"
      aria-label="Desk preview"
      data-mode={show3d ? "3d" : "static"}
      data-testid="desk-viewer"
    >
      <div
        className={cn(
          "relative h-72 w-full overflow-hidden rounded-xl border border-border bg-muted sm:h-96",
        )}
      >
        {show3d ? (
          <Boundary fallback={staticView}>
            <Suspense fallback={staticView}>
              <div className="h-full w-full" aria-hidden="true" data-testid="desk-canvas">
                <DeskCanvas
                  model={sceneModel}
                  preset={preset}
                  lightOn={model.light?.on === true}
                  reduced={reduced}
                />
              </div>
            </Suspense>
          </Boundary>
        ) : (
          staticView
        )}
      </div>

      <figcaption className="mt-2 grid gap-2 text-sm">
        <p aria-live="polite" data-testid="desk-description">
          {model.description}
        </p>
        {model.light ? (
          <div
            role="group"
            aria-label="Backboard light preview"
            className="flex flex-wrap items-center gap-2"
            data-testid="light-toggle"
          >
            <Lightbulb aria-hidden className="size-4 text-muted-foreground" />
            {([true, false] as const).map((on) => (
              <Button
                key={String(on)}
                variant="outline"
                size="sm"
                aria-pressed={model.light?.on === on}
                onClick={() => setLightOn(on)}
                className={cn(model.light?.on === on && "border-primary")}
              >
                Light {on ? "on" : "off"}
              </Button>
            ))}
            <span className="text-xs text-muted-foreground">
              On previews the desk in a dim room.
            </span>
          </div>
        ) : null}
        {show3d ? (
          <div role="group" aria-label="Camera angle" className="flex flex-wrap items-center gap-2">
            {PRESETS.map((p) => (
              <Button
                key={p.id}
                variant="outline"
                size="sm"
                aria-pressed={preset === p.id}
                onClick={() => setPreset(p.id)}
                className={cn(preset === p.id && "border-primary")}
              >
                {p.label}
              </Button>
            ))}
            <span className="text-xs text-muted-foreground">Drag to orbit, scroll to zoom.</span>
            {reduced ? (
              <Button variant="ghost" size="sm" onClick={() => setOptIn(false)}>
                Switch to static view
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            {!webgl ? (
              <p className="text-xs text-muted-foreground">
                Interactive 3D is unavailable in this browser, showing a front view.
              </p>
            ) : (
              <>
                <p className="text-xs text-muted-foreground">
                  Static view shown because you prefer reduced motion.
                </p>
                <Button variant="outline" size="sm" onClick={() => setOptIn(true)}>
                  <Box aria-hidden className="size-4" />
                  Show interactive 3D view
                </Button>
              </>
            )}
          </div>
        )}
      </figcaption>
    </figure>
  );
}
