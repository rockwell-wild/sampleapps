import * as THREE from "three";
import type { DeskModel } from "./model";

/**
 * Builds a plain three.js group from the desk's parts list, in metres with y up, for export.
 * Only the desk and the bundle items are included: no room, floor or lights, so it drops cleanly
 * into an AR viewer. The backboard light is an emissive bar when the model has it on.
 */
export function buildExportScene(model: DeskModel): THREE.Group {
  const root = new THREE.Group();
  root.name = "altis-desk";
  for (const p of model.parts) {
    const geo =
      p.kind === "box"
        ? new THREE.BoxGeometry(p.size[0], p.size[1], p.size[2])
        : new THREE.CylinderGeometry(p.size[0], p.size[0], p.size[1], 24);
    const mat = new THREE.MeshStandardMaterial({
      color: p.color,
      metalness: p.metalness,
      roughness: p.roughness,
      ...(p.glow && model.light?.on
        ? { emissive: new THREE.Color(p.glow), emissiveIntensity: 1 }
        : {}),
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.name = p.id;
    mesh.position.set(p.position[0], p.position[1], p.position[2]);
    root.add(mesh);
  }
  return root;
}

export type ModelFormat = "glb" | "usdz";

/** Exports the desk as a binary glTF (.glb) or a USDZ (iPhone and iPad open this one in AR). */
export async function exportDesk(model: DeskModel, format: ModelFormat): Promise<Blob> {
  const scene = buildExportScene(model);
  if (format === "glb") {
    const { GLTFExporter } = await import("three/examples/jsm/exporters/GLTFExporter.js");
    const data = await new GLTFExporter().parseAsync(scene, { binary: true });
    return new Blob([data as ArrayBuffer], { type: "model/gltf-binary" });
  }
  const { USDZExporter } = await import("three/examples/jsm/exporters/USDZExporter.js");
  const data = await new USDZExporter().parseAsync(scene);
  return new Blob([data as BlobPart], { type: "model/vnd.usdz+zip" });
}
