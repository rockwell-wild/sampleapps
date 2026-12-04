import { ImageResponse } from "next/og";

/**
 * Share cards (Open Graph and Twitter), drawn from the site's own design tokens in app/globals.css (dark
 * scheme). Nothing is fetched: ImageResponse uses its bundled default font, and there are no images,
 * so building or serving a card makes no external request.
 */
export const OG_SIZE = { width: 1200, height: 630 } as const;
export const OG_TYPE = "image/png";

const COLORS = {
  background: "#000000",
  card: "#141416",
  border: "#38383a",
  foreground: "#f5f5f7",
  muted: "#a1a1a6",
  primary: "#0a6cdb",
  link: "#2997ff",
};

export function ogCard(c: { kicker: string; title: string; subtitle: string; tags?: string[] }) {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: COLORS.background,
        color: COLORS.foreground,
        padding: 72,
        borderTop: `12px solid ${COLORS.primary}`,
      }}
    >
      <div style={{ display: "flex", fontSize: 30, color: COLORS.link, letterSpacing: 1 }}>
        {c.kicker}
      </div>
      <div style={{ display: "flex", flexDirection: "column" }}>
        <div style={{ display: "flex", fontSize: 92, fontWeight: 700, lineHeight: 1.05 }}>
          {c.title}
        </div>
        <div
          style={{
            display: "flex",
            marginTop: 28,
            fontSize: 38,
            lineHeight: 1.3,
            color: COLORS.muted,
            maxWidth: 980,
          }}
        >
          {c.subtitle}
        </div>
        {c.tags?.length ? (
          <div style={{ display: "flex", marginTop: 40 }}>
            {c.tags.map((t) => (
              <div
                key={t}
                style={{
                  display: "flex",
                  marginRight: 16,
                  padding: "8px 20px",
                  fontSize: 26,
                  color: COLORS.foreground,
                  background: COLORS.card,
                  border: `2px solid ${COLORS.border}`,
                  borderRadius: 999,
                }}
              >
                {t}
              </div>
            ))}
          </div>
        ) : null}
      </div>
      <div style={{ display: "flex", fontSize: 26, color: COLORS.muted }}>
        All data is fictional. Not affiliated with any employer or vendor.
      </div>
    </div>,
    { ...OG_SIZE },
  );
}
