import { routes } from "@/lib/api/routes";
import { deleteTask, patchTask } from "@/lib/api/endpoints/tasks";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  PATCH: patchTask,
  DELETE: deleteTask,
});
