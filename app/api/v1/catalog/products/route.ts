import { toRoute } from "@/lib/api/endpoint";
import { listProducts } from "@/lib/api/endpoints/catalog";

export const GET = toRoute(listProducts);
