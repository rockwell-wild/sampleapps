import { routes } from "@/lib/api/routes";
import { previewOrderSync, sendOrderSync } from "@/lib/api/endpoints/sync";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: previewOrderSync,
  POST: sendOrderSync,
});
