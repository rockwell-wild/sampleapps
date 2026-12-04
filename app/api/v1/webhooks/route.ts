import { toRoute } from "@/lib/api/endpoint";
import { listWebhooks } from "@/lib/api/endpoints/webhooks";

export const GET = toRoute(listWebhooks);
