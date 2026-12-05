import { routes } from "@/lib/api/routes";
import { remindTask } from "@/lib/api/endpoints/tasks";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({ POST: remindTask });
