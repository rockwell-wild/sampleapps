import { routes } from "@/lib/api/routes";
import { activityEndpoint } from "@/lib/api/endpoints/activity";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ GET: activityEndpoint });
