import { toRoute } from "@/lib/api/endpoint";
import { createTask, listTasks } from "@/lib/api/endpoints/tasks";

export const GET = toRoute(listTasks);
export const POST = toRoute(createTask);
