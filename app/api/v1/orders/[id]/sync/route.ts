import { toRoute } from "@/lib/api/endpoint";
import { previewOrderSync, sendOrderSync } from "@/lib/api/endpoints/sync";

export const GET = toRoute(previewOrderSync);
export const POST = toRoute(sendOrderSync);
