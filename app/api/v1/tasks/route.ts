import { routes } from "@/lib/api/routes";
import { createTask, listTasks } from "@/lib/api/endpoints/tasks";

export const { GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS } = routes({
  GET: listTasks,
  POST: createTask,
});
