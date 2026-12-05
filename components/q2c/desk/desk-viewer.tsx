"use client";

import {
  Component,
  lazy,
  Suspense,
  useCallback,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Box, Download, Lightbulb } from "lucide-react";
import type { ModelFormat } from "@/lib/desk/export-model";
import { Button } from "@/components/ui/button";
import { buildDesk, type DeskExtras } from "@/lib/desk/model";
import { SCENES, type SceneId } from "@/lib/desk/scenes";
import type { Selection } from "@/lib/rules";
import { cn } from "@/lib/utils";
import type { CameraPreset } from "./desk-canvas";
import { DeskStatic } from "./desk-static";
import { useCoarsePointer, usePrefersReducedMotion, useWebGl } from "./use-env";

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
export function DeskViewer({
  selection,
  extras,
}: {
  selection: Selection;
  /** The chair and mat picked in "Complete the setup", shown with the desk. */
  extras?: DeskExtras;
}) {
  const [lightOn, setLightOn] = useState(true);
  const [scene, setScene] = useState<SceneId>("light");
  const chair = extras?.chair ?? null;
  const mat = extras?.mat ?? false;
  const model = useMemo(
    () => buildDesk(selection, { lightOn, extras: { chair, mat } }),
    [selection, lightOn, chair, mat],
  );
  // The canvas animates the light itself, so it gets the unlit model and the target state.
  const sceneModel = useMemo(
    () => buildDesk(selection, { lightOn: false, extras: { chair, mat } }),
    [selection, chair, mat],
  );
  const webgl = useWebGl();
  const coarse = useCoarsePointer();
  // Set when the GPU drops the context; the picture falls back to the static view until retried.
  const [lost, setLost] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const reduced = usePrefersReducedMotion();
  const [optIn, setOptIn] = useState(false);
  const [preset, setPreset] = useState<CameraPreset>("perspective");
  const capture = useRef<(() => string) | null>(null);
  const onCapture = useCallback((fn: () => string) => {
    capture.current = fn;
  }, []);
  const [saveError, setSaveError] = useState(false);
  const [exporting, setExporting] = useState<ModelFormat | null>(null);

  /** Saves the desk as a 3D file: .glb for most tools and Android, .usdz for AR on iPhone and iPad. */
  async function exportModel(format: ModelFormat) {
    setExporting(format);
    try {
      // three.js comes with the exporter, on click: a static import put it on every product page.
      const { exportDesk } = await import("@/lib/desk/export-model");
      const blob = await exportDesk(model, format);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `altis-desk.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setSaveError(false);
    } catch {
      setSaveError(true);
    } finally {
      setExporting(null);
    }
  }

  /** Saves what is on screen right now: the current angle, background and light. */
  function download() {
    try {
      const url = capture.current?.();
      if (!url) throw new Error("not ready");
      const a = document.createElement("a");
      a.href = url;
      a.download = `altis-desk-${scene}-${preset}.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setSaveError(false);
    } catch {
      setSaveError(true);
    }
  }

  const show3d = webgl && (!reduced || optIn) && !lost;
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
                  scene={scene}
                  onCapture={onCapture}
                  onLost={() => setLost(true)}
                  light={coarse}
                  key={attempt}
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
          <div
            role="group"
            aria-label="Background"
            className="flex flex-wrap items-center gap-2"
            data-testid="scene-picker"
          >
            <span className="text-xs text-muted-foreground">Background</span>
            {SCENES.map((sc) => (
              <Button
                key={sc.id}
                variant="outline"
                size="sm"
                aria-pressed={scene === sc.id}
                onClick={() => setScene(sc.id)}
                className={cn(scene === sc.id && "border-primary")}
              >
                {sc.label}
              </Button>
            ))}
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
            <Button variant="outline" size="sm" onClick={download} data-testid="download-image">
              <Download aria-hidden className="size-4" />
              Download image
            </Button>
            {(["glb", "usdz"] as const).map((f) => (
              <Button
                key={f}
                variant="outline"
                size="sm"
                disabled={exporting !== null}
                onClick={() => void exportModel(f)}
                data-testid={`download-${f}`}
              >
                <Box aria-hidden className="size-4" />
                {f === "glb" ? "3D model (.glb)" : "AR file (.usdz)"}
              </Button>
            ))}
            {saveError ? (
              <span role="alert" className="text-xs text-danger">
                Could not save the file. Try again in a moment.
              </span>
            ) : null}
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
            ) : lost ? (
              <>
                <p role="status" className="text-xs text-muted-foreground" data-testid="gl-lost">
                  The 3D view stopped because the device ran out of graphics memory. Showing a front
                  view. Retrying uses the light background, which is the lightest.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setScene("light");
                    setLost(false);
                    setAttempt((n) => n + 1);
                  }}
                >
                  <Box aria-hidden className="size-4" />
                  Try 3D again
                </Button>
              </>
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
