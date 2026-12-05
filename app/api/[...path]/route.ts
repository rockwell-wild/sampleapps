import { jsonError, METHODS } from "@/lib/api/routes";

/**
 * Any `/api/*` path with no route file. Static routes win over this catch-all, so it only answers
 * paths the API does not have, with the same JSON error shape as every other API error.
 */
const notFound = (req: Request) =>
  jsonError(req, 404, "not_found", "No API route matches this path.");

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = Object.fromEntries(
  METHODS.map((m) => [m, notFound]),
) as Record<(typeof METHODS)[number], typeof notFound>;
