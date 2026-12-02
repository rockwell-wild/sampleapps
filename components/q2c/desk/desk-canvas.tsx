"use client";

import { useEffect } from "react";
import { Canvas, useThree } from "@react-three/fiber";
import { OrbitControls } from "@react-three/drei";
import type { DeskModel } from "@/lib/desk/model";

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
        <mesh key={p.id} position={p.position as [number, number, number]} castShadow receiveShadow>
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

/**
 * Procedural-geometry desk scene. No external model, texture or HDR files are loaded.
 * frameloop="demand": renders only when options, the camera preset or the orbit controls change,
 * so it is idle (no animation loop) the rest of the time. No auto-rotation, ever.
 */
export default function DeskCanvas({ model, preset }: { model: DeskModel; preset: CameraPreset }) {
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
      <ambientLight intensity={0.9} />
      <directionalLight
        position={[3, 5, 3]}
        intensity={1.6}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-3}
        shadow-camera-right={3}
        shadow-camera-top={3}
        shadow-camera-bottom={-3}
      />
      <directionalLight position={[-3, 2, -2]} intensity={0.5} />
      <Parts model={model} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[12, 12]} />
        <shadowMaterial opacity={0.22} />
      </mesh>
      <gridHelper args={[8, 16, "#aab2bd", "#d3d9e0"]} position={[0, 0.001, 0]} />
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
