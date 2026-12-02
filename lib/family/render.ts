import { lifespan } from "./dates";
import type { TreeLayout } from "./layout";
import { displayName, type TreeData } from "./types";

/** Geometry shared by the on-screen SVG and the static export. One layout cell is CELL_W x CELL_H px; a card spans 2 x 2 cells. */
export const CELL_W = 80;
export const CELL_H = 56;
export const CARD_W = 2 * CELL_W - 16;
export const CARD_H = 2 * CELL_H - 24;
export const CARD_INSET_X = 8;
export const CARD_INSET_Y = 12;
export const PAD = 32;

export const truncate = (s: string, max: number) =>
  s.length > max ? `${s.slice(0, Math.max(1, max - 1))}…` : s;

export function cardLines(data: TreeData, id: string): { name: string; sub: string; life: string } {
  const p = data.people[id]!;
  const given = p.given.trim();
  const surname = p.surname.trim();
  if (!given && !surname)
    return { name: "Unnamed person", sub: "", life: lifespan(p.birth, p.death) };
  return {
    name: truncate(given || surname, 20),
    sub: given ? truncate(surname, 22) : "",
    life: lifespan(p.birth, p.death),
  };
}

const esc = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!,
  );

export function layoutBounds(layout: TreeLayout) {
  return { width: layout.width * CELL_W + PAD * 2, height: layout.height * CELL_H + PAD * 2 };
}

/**
 * Self-contained SVG (literal colors, no CSS variables, no external references) for PNG export and
 * printing. Always light themed so it prints well. All text is escaped.
 */
export function renderStaticSvg(
  data: TreeData,
  layout: TreeLayout,
  opts: { title?: string; focusId?: string | null } = {},
): string {
  const { width, height } = layoutBounds(layout);
  const head = opts.title ? 28 : 0;
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height + head}" viewBox="0 0 ${width} ${height + head}" font-family="system-ui, -apple-system, Segoe UI, Roboto, sans-serif">`,
  );
  parts.push(`<rect width="100%" height="100%" fill="#ffffff"/>`);
  if (opts.title)
    parts.push(`<text x="${PAD}" y="22" font-size="14" fill="#334155">${esc(opts.title)}</text>`);
  parts.push(
    `<g transform="translate(${PAD} ${PAD + head})" stroke="#64748b" stroke-width="1.5" fill="none" stroke-linecap="square">`,
  );
  for (const [x1, y1, x2, y2] of layout.connectors)
    parts.push(
      `<line x1="${x1 * CELL_W}" y1="${y1 * CELL_H}" x2="${x2 * CELL_W}" y2="${y2 * CELL_H}"/>`,
    );
  parts.push(`</g><g transform="translate(${PAD} ${PAD + head})">`);
  for (const n of layout.nodes) {
    const p = data.people[n.id];
    if (!p) continue;
    const x = n.left * CELL_W + CARD_INSET_X;
    const y = n.top * CELL_H + CARD_INSET_Y;
    const l = cardLines(data, n.id);
    const focus = opts.focusId === n.id;
    parts.push(
      `<g><rect x="${x}" y="${y}" width="${CARD_W}" height="${CARD_H}" rx="8" fill="#ffffff" stroke="${focus ? "#1d4ed8" : "#475569"}" stroke-width="${focus ? 3 : 1.5}"/>`,
    );
    const tx = p.photo ? x + 46 : x + 12;
    if (p.photo)
      parts.push(
        `<image href="${esc(p.photo)}" x="${x + 8}" y="${y + 8}" width="32" height="32" preserveAspectRatio="xMidYMid slice"/>`,
      );
    parts.push(
      `<text x="${tx}" y="${y + 24}" font-size="14" font-weight="600" fill="#0f172a">${esc(l.name)}</text>`,
    );
    if (l.sub)
      parts.push(
        `<text x="${tx}" y="${y + 42}" font-size="13" fill="#0f172a">${esc(l.sub)}</text>`,
      );
    if (l.life)
      parts.push(
        `<text x="${x + 12}" y="${y + CARD_H - 18}" font-size="12" fill="#475569">${esc(l.life)}</text>`,
      );
    parts.push(`<title>${esc(displayName(p))}</title></g>`);
  }
  parts.push(`</g></svg>`);
  return parts.join("");
}
