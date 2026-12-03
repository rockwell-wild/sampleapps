import { toRoute } from "@/lib/api/endpoint";
import { deleteTask, patchTask } from "@/lib/api/endpoints/tasks";

export const DELETE = toRoute(deleteTask);
export const PATCH = toRoute(patchTask);
