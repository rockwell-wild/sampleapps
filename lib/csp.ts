import { THEME_BOOTSTRAP } from "./q2c/theme-bootstrap";

/**
 * Content-Security-Policy for every route. Plain strings only, so next.config.ts, proxy.ts and the tests
 * can all import it.
 *
 * Three policies:
 * - `appCsp(nonce)`: dynamic pages (/quote-to-cash, /api-panel). Scripts need the per-request nonce
 *   (set by proxy.ts, applied by Next to its own scripts) or the hash of the one inline theme script, so
 *   an injected inline script does not run and 'unsafe-inline' is gone for scripts.
 * - `staticCsp`: statically generated pages (/, /tour, 404s). A per-request nonce would force them to
 *   render on every request, so they keep 'unsafe-inline' for scripts and still block foreign hosts,
 *   plugins, framing and foreign form posts. See the README for the tradeoff.
 * - `familyTreeCsp`: the Family Tree, which is static too and must never talk to another origin.
 * Styles keep 'unsafe-inline' everywhere: React `style` attributes cannot carry a nonce.
 */

const isDev = process.env.NODE_ENV !== "production";

const common = (connect: string) => [
  "default-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src ${connect}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
];

const connect = `'self'${isDev ? " ws: wss:" : ""}`;
const evalInDev = isDev ? " 'unsafe-eval'" : "";

/** sha256 of the inline theme script, as a CSP source. Computed once per server instance. */
let themeHash: Promise<string> | undefined;
export function themeScriptSource(): Promise<string> {
  themeHash ??= crypto.subtle
    .digest("SHA-256", new TextEncoder().encode(THEME_BOOTSTRAP))
    .then((d) => `'sha256-${btoa(String.fromCharCode(...new Uint8Array(d)))}'`);
  return themeHash;
}

/** Dynamic pages: no 'unsafe-inline' for scripts. */
export const appCsp = (nonce: string, themeSource: string) =>
  [
    ...common(connect),
    `script-src 'self' 'nonce-${nonce}' ${themeSource}${evalInDev}`,
    "worker-src 'self' blob:",
  ].join("; ");

/** Static pages: inline scripts allowed because their content is not known to the server. */
export const staticCsp = [
  ...common(connect),
  `script-src 'self' 'unsafe-inline'${evalInDev}`,
  "worker-src 'self' blob:",
].join("; ");

export const familyTreeCsp = [
  ...common(connect),
  `script-src 'self' 'unsafe-inline'${evalInDev}`,
].join("; ");

/** JSON and event-stream responses: nothing may load or frame from them. */
export const apiCsp = "default-src 'none'; frame-ancestors 'none'";

/**
 * Safety valve: CSP_REPORT_ONLY=1 sends the same policies as Content-Security-Policy-Report-Only, so a
 * policy that breaks something in production (a third-party script, say) can be loosened to
 * log-only with an environment variable instead of a code change.
 */
export const cspHeaderName = () =>
  process.env.CSP_REPORT_ONLY === "1"
    ? "Content-Security-Policy-Report-Only"
    : "Content-Security-Policy";
