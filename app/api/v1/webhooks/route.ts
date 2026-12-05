import { routes } from "@/lib/api/routes";
import { listWebhooks } from "@/lib/api/endpoints/webhooks";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: listWebhooks });
