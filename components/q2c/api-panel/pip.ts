/** Document Picture-in-Picture is Chromium-only and optional; everything here is feature-detected. */

export interface DocumentPip {
  requestWindow: (opts?: { width?: number; height?: number }) => Promise<Window>;
}

export const pipApi = (): DocumentPip | null => {
  const api = (window as unknown as { documentPictureInPicture?: DocumentPip })
    .documentPictureInPicture;
  return api && typeof api.requestWindow === "function" ? api : null;
};

/** The floating window starts empty, so the app's stylesheets and theme are copied into it. */
export function copyStylesInto(target: Document): void {
  target.documentElement.lang = document.documentElement.lang;
  target.documentElement.className = document.documentElement.className;
  for (const sheet of Array.from(document.styleSheets)) {
    try {
      const css = Array.from(sheet.cssRules)
        .map((r) => r.cssText)
        .join("\n");
      const style = target.createElement("style");
      style.textContent = css;
      target.head.appendChild(style);
    } catch {
      if (sheet.href) {
        const link = target.createElement("link");
        link.rel = "stylesheet";
        link.href = sheet.href;
        target.head.appendChild(link);
      }
    }
  }
  target.body.className = "bg-background text-foreground";
  target.body.style.margin = "0";
}
