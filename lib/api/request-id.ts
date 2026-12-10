/**
 * Request ids come from the browser (the API panel matches its calls to the server's log by them), so
 * they are echoed and logged only if short and plain: at most 64 letters, digits, dots, underscores or
 * hyphens (a UUID fits). Anything else gets a fresh id, so a header cannot stuff the logs or a response.
 */
export const REQUEST_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;

export function requestIdFrom(headers: Headers): string {
  const given = headers.get("x-request-id");
  return given && REQUEST_ID_RE.test(given) ? given : crypto.randomUUID();
}
