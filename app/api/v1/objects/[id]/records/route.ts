import { toRoute } from "@/lib/api/endpoint";
import { createObjectRecord, listObjectRecords } from "@/lib/api/endpoints/objects";

export const GET = toRoute(listObjectRecords);
export const POST = toRoute(createObjectRecord);
