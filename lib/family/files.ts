import { parseGedcom, MAX_GEDCOM_CHARS, serializeGedcom } from "./gedcom";
import { redactLiving } from "./privacy";
import { treeSchema, type TreeData } from "./types";

/** Browser file helpers. Everything here reads and writes local files only. */

export const MAX_IMPORT_BYTES = 6_000_000;

export interface ImportReport {
  tree: TreeData;
  format: "gedcom" | "json";
  warnings: string[];
  stats: { people: number; families: number };
}

export async function readImportFile(file: File): Promise<ImportReport> {
  if (file.size > MAX_IMPORT_BYTES) throw new Error("That file is too large (limit about 6 MB).");
  const text = await file.text();
  return parseImport(text);
}

export function parseImport(text: string): ImportReport {
  const head = text.replace(/^﻿/, "").trimStart();
  if (head.startsWith("{")) {
    if (text.length > MAX_GEDCOM_CHARS) throw new Error("That file is too large.");
    let raw: unknown;
    try {
      raw = JSON.parse(head);
    } catch {
      throw new Error("That file is not valid JSON.");
    }
    const parsed = treeSchema.safeParse(raw);
    if (!parsed.success)
      throw new Error(
        "That JSON file is not a tree exported from this app (or it exceeds the size limits).",
      );
    const tree = { ...parsed.data, sample: false };
    const warnings: string[] = [];
    // Links to people who are not in the file would be invisible; drop and say so.
    let dropped = 0;
    for (const f of Object.values(tree.families)) {
      const partners = f.partners.filter((p) => tree.people[p]);
      const children = f.children.filter((c) => tree.people[c.personId]);
      dropped += f.partners.length - partners.length + f.children.length - children.length;
      f.partners = partners;
      f.children = children;
    }
    if (dropped)
      warnings.push(
        `${dropped} link${dropped === 1 ? "" : "s"} to people that are not in the file ${dropped === 1 ? "was" : "were"} dropped.`,
      );
    return {
      tree,
      format: "json",
      warnings,
      stats: {
        people: Object.keys(tree.people).length,
        families: Object.keys(tree.families).length,
      },
    };
  }
  const g = parseGedcom(text);
  return { tree: g.tree, format: "gedcom", warnings: g.warnings, stats: g.stats };
}

/** Living people are exported by name only. The full record never leaves the browser. */
export const exportJson = (tree: TreeData): string =>
  JSON.stringify({ ...redactLiving(tree), sample: false }, null, 2);
export const exportGedcom = serializeGedcom;

export function download(filename: string, data: Blob | string, type = "text/plain;charset=utf-8") {
  const blob = typeof data === "string" ? new Blob([data], { type }) : data;
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Rasterizes a static SVG string to a PNG blob using a canvas. No network access is involved (data: URL). */
export async function svgToPng(
  svg: string,
  width: number,
  height: number,
  scale = 2,
): Promise<Blob> {
  const maxDim = 8000;
  const k = Math.min(scale, maxDim / Math.max(width, height));
  const img = new Image();
  img.decoding = "async";
  const loaded = new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => reject(new Error("The image could not be rendered."));
  });
  img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  await loaded;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * k));
  canvas.height = Math.max(1, Math.round(height * k));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas is not available in this browser.");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("PNG export failed."))), "image/png"),
  );
}

/**
 * Downscales a user photo to a small JPEG data URL that stays on this device. Returns null when
 * the file is not a supported image or cannot be reduced under the size limit.
 */
export async function photoToDataUrl(file: File, maxChars = 180_000): Promise<string | null> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type) || file.size > 10_000_000) return null;
  const bitmap = await createImageBitmap(file).catch(() => null);
  if (!bitmap) return null;
  for (const side of [256, 192, 128, 96]) {
    const k = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * k));
    canvas.height = Math.max(1, Math.round(bitmap.height * k));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    for (const q of [0.82, 0.65, 0.5]) {
      const url = canvas.toDataURL("image/jpeg", q);
      if (url.length <= maxChars) {
        bitmap.close();
        return url;
      }
    }
  }
  bitmap.close();
  return null;
}
