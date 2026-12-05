"use client";

import { useEffect, useState } from "react";

/** A QR code drawn as one SVG path (no inline styles, so the strict CSP is untouched). */
export function QrCode({ value, label }: { value: string; label: string }) {
  const [d, setD] = useState<{ path: string; size: number } | null>(null);
  useEffect(() => {
    let live = true;
    void import("qrcode-generator").then(({ default: qrcode }) => {
      if (!live) return;
      const qr = qrcode(0, "M");
      qr.addData(value);
      qr.make();
      const n = qr.getModuleCount();
      let path = "";
      for (let r = 0; r < n; r++)
        for (let c = 0; c < n; c++) if (qr.isDark(r, c)) path += `M${c + 2} ${r + 2}h1v1h-1z`;
      setD({ path, size: n + 4 });
    });
    return () => {
      live = false;
    };
  }, [value]);
  if (!d) return <div className="size-40 rounded-lg bg-muted" aria-hidden />;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${d.size} ${d.size}`}
      className="size-40 rounded-lg bg-white"
      shapeRendering="crispEdges"
    >
      <path d={d.path} fill="#000" />
    </svg>
  );
}
