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
          <meshStandardMaterial
            color={p.color}
            metalness={p.metalness}
            roughness={p.roughness}
            emissive={p.glow && model.light?.on ? p.glow : "#000000"}
            emissiveIntensity={p.glow && model.light?.on ? 2.2 : 0}
          />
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
  // Lighting the backboard light is only visible in a dim room, so "on" previews the desk at dusk.
  const dusk = model.light?.on === true;
  const bar = model.parts.find((p) => p.id === "light-bar");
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
      <color attach="background" args={[dusk ? "#171b21" : "#eef1f5"]} />
      <ambientLight intensity={dusk ? 0.42 : 0.9} />
      {dusk && bar ? (
        <>
          <pointLight
            position={[bar.position[0], bar.position[1] - 0.12, bar.position[2] + 0.25]}
            color={model.light?.color}
            intensity={2.2}
            distance={4}
            decay={1.4}
          />
          <pointLight
            position={[
              bar.position[0] - bar.size[0] / 3,
              bar.position[1] - 0.05,
              bar.position[2] + 0.2,
            ]}
            color={model.light?.color}
            intensity={1.4}
            distance={3}
            decay={1.4}
          />
          <pointLight
            position={[
              bar.position[0] + bar.size[0] / 3,
              bar.position[1] - 0.05,
              bar.position[2] + 0.2,
            ]}
            color={model.light?.color}
            intensity={1.4}
            distance={3}
            decay={1.4}
          />
        </>
      ) : null}
      <directionalLight
        position={[3, 5, 3]}
        intensity={dusk ? 0.35 : 1.6}
        castShadow
        shadow-mapSize={[1024, 1024]}
        shadow-camera-left={-3}
        shadow-camera-right={3}
        shadow-camera-top={3}
        shadow-camera-bottom={-3}
      />
      <directionalLight position={[-3, 2, -2]} intensity={dusk ? 0.12 : 0.5} />
      <Parts model={model} />
      <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0, 0]} receiveShadow>
        <planeGeometry args={[12, 12]} />
        <shadowMaterial opacity={0.22} />
      </mesh>
      <gridHelper
        args={dusk ? [8, 16, "#3a424d", "#262c35"] : [8, 16, "#aab2bd", "#d3d9e0"]}
        position={[0, 0.001, 0]}
      />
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
