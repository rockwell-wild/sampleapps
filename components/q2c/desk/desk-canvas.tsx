"use client";

import { useEffect, useMemo, useRef } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import * as THREE from "three";
import { OrbitControls } from "@react-three/drei";
import { LIGHT_COLOR, type DeskModel } from "@/lib/desk/model";
import { levelOf, lightAt, step } from "@/lib/desk/light-curve";

export type CameraPreset = "perspective" | "front" | "side" | "top";

const TARGET: [number, number, number] = [0, 0.55, 0];

function presetPosition(preset: CameraPreset, widthM: number): [number, number, number] {
  const k = Math.max(1, widthM / 1.5);
  switch (preset) {
    case "front":
      return [0, 0.8, 3.4 * k];
    case "side":
      return [3.2 * k, 0.8, 0];
    case "top":
      return [0, 4.2 * k, 0.01];
    default:
      return [2.3 * k, 1.7 * k, 2.6 * k];
  }
}

function CameraRig({ preset, widthM }: { preset: CameraPreset; widthM: number }) {
  const camera = useThree((s) => s.camera);
  const controls = useThree((s) => s.controls) as { update?: () => void } | null;
  const invalidate = useThree((s) => s.invalidate);
  useEffect(() => {
    camera.position.set(...presetPosition(preset, widthM));
    camera.lookAt(...TARGET);
    controls?.update?.();
    invalidate();
  }, [preset, widthM, camera, controls, invalidate]);
  return null;
}

function Parts({ model }: { model: DeskModel }) {
  return (
    <group>
      {model.parts.map((p) => (
        <mesh
          key={p.id}
          name={p.id}
          position={p.position as [number, number, number]}
          castShadow
          receiveShadow
        >
          {p.kind === "box" ? (
            <boxGeometry args={p.size as [number, number, number]} />
          ) : (
            <cylinderGeometry args={[p.size[0], p.size[0], p.size[1], 24]} />
          )}
          <meshStandardMaterial color={p.color} metalness={p.metalness} roughness={p.roughness} />
        </mesh>
      ))}
    </group>
  );
}

const DAY = new THREE.Color("#eef1f5");
const MID = new THREE.Color("#3f4a5c"); // a cool blue-grey halfway, so the dimming never turns muddy
const DUSK = new THREE.Color("#14181e");
const AMBER = new THREE.Color("#ff9d4d");
const WARM = new THREE.Color(LIGHT_COLOR);

/** A soft vertical fall-off (bright at the top) with feathered sides. Drawn, not loaded: no image files. */
function washTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 128;
  c.height = 256;
  const g = c.getContext("2d")!;
  const v = g.createLinearGradient(0, 0, 0, 256);
  v.addColorStop(0, "rgba(255,255,255,1)");
  v.addColorStop(0.35, "rgba(255,255,255,0.38)");
  v.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = v;
  g.fillRect(0, 0, 128, 256);
  g.globalCompositeOperation = "destination-in";
  const h = g.createLinearGradient(0, 0, 128, 0);
  h.addColorStop(0, "rgba(0,0,0,0)");
  h.addColorStop(0.14, "rgba(0,0,0,1)");
  h.addColorStop(0.86, "rgba(0,0,0,1)");
  h.addColorStop(1, "rgba(0,0,0,0)");
  g.fillStyle = h;
  g.fillRect(0, 0, 128, 256);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

const BG = new THREE.Color();
const TINT = new THREE.Color();

/** Writes one frame of the light into the scene. Plain three.js: no React state, so nothing re-renders. */
function applyLight(
  scene: THREE.Scene,
  canvas: HTMLCanvasElement,
  level: number,
  o: {
    ambient: React.RefObject<THREE.AmbientLight | null>;
    key: React.RefObject<THREE.DirectionalLight | null>;
    fill: React.RefObject<THREE.DirectionalLight | null>;
    p1: React.RefObject<THREE.PointLight | null>;
    p2: React.RefObject<THREE.PointLight | null>;
    wall: React.RefObject<THREE.MeshBasicMaterial | null>;
    pool: React.RefObject<THREE.MeshBasicMaterial | null>;
  },
) {
  const L = lightAt(level);
  if (L.dusk < 0.5) BG.copy(DAY).lerp(MID, L.dusk * 2);
  else BG.copy(MID).lerp(DUSK, (L.dusk - 0.5) * 2);
  scene.background = BG;
  if (o.ambient.current) o.ambient.current.intensity = L.ambient;
  if (o.key.current) o.key.current.intensity = L.key;
  if (o.fill.current) o.fill.current.intensity = L.fill;
  TINT.copy(AMBER).lerp(WARM, L.warmth);
  for (const pl of [o.p1.current, o.p2.current])
    if (pl) {
      pl.intensity = L.point;
      pl.color.copy(TINT);
    }
  if (o.wall.current) {
    o.wall.current.opacity = L.wash;
    o.wall.current.color.copy(TINT);
  }
  if (o.pool.current) {
    o.pool.current.opacity = L.wash * 0.8;
    o.pool.current.color.copy(TINT);
  }
  const mesh = scene.getObjectByName("light-bar") as THREE.Mesh | undefined;
  if (mesh) {
    const m = mesh.material as THREE.MeshStandardMaterial;
    m.emissive.copy(TINT);
    m.emissiveIntensity = L.glow;
  }
  const grid = scene.getObjectByName("grid") as THREE.GridHelper | undefined;
  if (grid) {
    const gm = grid.material as THREE.LineBasicMaterial;
    gm.transparent = true;
    gm.opacity = L.grid;
  }
  // For tests and debugging: the live level, on the canvas element.
  canvas.dataset.light = level.toFixed(2);
}

/**
 * The backboard light, and the room's answer to it. One eased level drives the bar, its colour
 * temperature, the wash on the backboard and the desk, two point lights, and the dimming of the room
 * (see lib/desk/light-curve.ts). It only ticks while the level is moving: the scene is otherwise idle
 * (frameloop="demand"), so there is no loop to burn battery.
 */
function LightRig({ model, lit, reduced }: { model: DeskModel; lit: boolean; reduced: boolean }) {
  const invalidate = useThree((st) => st.invalidate);
  const bar = model.parts.find((p) => p.id === "light-bar");
  const target: 0 | 1 = lit && bar ? 1 : 0;
  // Always starts dark, so a build that arrives lit (the tour link) warms up as the scene appears.
  const raw = useRef<number>(0);
  const rising = useRef(target === 1);
  const ambient = useRef<THREE.AmbientLight>(null);
  const key = useRef<THREE.DirectionalLight>(null);
  const fill = useRef<THREE.DirectionalLight>(null);
  const p1 = useRef<THREE.PointLight>(null);
  const p2 = useRef<THREE.PointLight>(null);
  const wall = useRef<THREE.MeshBasicMaterial>(null);
  const pool = useRef<THREE.MeshBasicMaterial>(null);
  const tex = useMemo(() => washTexture(), []);
  // A change of target (or a rebuilt bar mesh) starts a tick; settled scenes do not tick at all.
  useEffect(() => {
    rising.current = target === 1;
    invalidate();
  }, [target, invalidate, model]);

  useFrame(({ scene, gl }, dt) => {
    const next = step(raw.current, target, Math.min(dt, 0.05), reduced);
    raw.current = next;
    applyLight(scene, gl.domElement, levelOf(next, rising.current), {
      ambient,
      key,
      fill,
      p1,
      p2,
      wall,
      pool,
    });
    if (next !== target) invalidate();
  });

  const lights = (
    <>
      <ambientLight ref={ambient} intensity={0.9} />
      <directionalLight
        ref={key}
        position={[3, 5, 3]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-3}
        shadow-camera-right={3}
        shadow-camera-top={3}
        shadow-camera-bottom={-3}
      />
      <directionalLight ref={fill} position={[-3, 2, -2]} intensity={0.5} />
    </>
  );
  if (!bar) return lights;
  const [bx, by, bz] = bar.position as [number, number, number];
  const [bw] = bar.size as [number, number, number];
  const top = by - bar.size[1] / 2;
  const deskY = model.heightM;
  const wallH = top - deskY - 0.01;
  const faceZ = bz - bar.size[2] / 2 - 0.0005; // just in front of the backboard's face
  return (
    <>
      {lights}
      <pointLight
        ref={p1}
        position={[bx - bw / 3, by - 0.05, bz + 0.2]}
        distance={3}
        decay={1.4}
        intensity={0}
      />
      <pointLight
        ref={p2}
        position={[bx + bw / 3, by - 0.05, bz + 0.2]}
        distance={3}
        decay={1.4}
        intensity={0}
      />
      <mesh position={[bx, deskY + 0.01 + wallH / 2, faceZ]} renderOrder={2}>
        <planeGeometry args={[bw, wallH]} />
        <meshBasicMaterial
          ref={wall}
          map={tex}
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
      <mesh
        position={[bx, deskY + 0.004, bz + 0.02 + 0.22]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={2}
      >
        <planeGeometry args={[bw * 0.9, 0.44]} />
        <meshBasicMaterial
          ref={pool}
          map={tex}
          transparent
          opacity={0}
          depthWrite={false}
          blending={THREE.AdditiveBlending}
          toneMapped={false}
        />
      </mesh>
    </>
  );
}

/**
 * Procedural-geometry desk scene. No external model, texture or HDR files are loaded.
 * frameloop="demand": renders only when options, the camera preset, the orbit controls or the light
 * level change, so it is idle (no animation loop) the rest of the time. No auto-rotation, ever.
 */
export default function DeskCanvas({
  model,
  preset,
  lightOn,
  reduced,
}: {
  /** Built with the light off: the canvas animates the light itself, so the bar never pops. */
  model: DeskModel;
  preset: CameraPreset;
  lightOn: boolean;
  reduced: boolean;
}) {
  return (
    <Canvas
      frameloop="demand"
      shadows
      dpr={[1, 2]}
      camera={{
        fov: 40,
        near: 0.1,
        far: 50,
        position: presetPosition("perspective", model.widthM),
      }}
      gl={{ antialias: true, powerPreference: "low-power" }}
    >
      <color attach="background" args={["#eef1f5"]} />
      <Parts model={model} />
      <LightRig model={model} lit={lightOn} reduced={reduced} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[12, 12]} />
        <shadowMaterial opacity={0.22} />
      </mesh>
      <gridHelper name="grid" args={[8, 16, "#aab2bd", "#d3d9e0"]} position={[0, 0.001, 0]} />
      <OrbitControls
        makeDefault
        target={TARGET}
        enableDamping={false}
        enablePan={false}
        minDistance={1.4}
        maxDistance={7}
        maxPolarAngle={Math.PI / 2 - 0.02}
      />
      <CameraRig preset={preset} widthM={model.widthM} />
    </Canvas>
  );
}
