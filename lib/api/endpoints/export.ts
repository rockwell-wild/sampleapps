import "server-only";
import { defineEndpoint, json } from "@/lib/api/endpoint";
import { exportAll } from "@/lib/api/responses/setup";
import { KINDS, listRecords, type Kind } from "@/lib/data/records";

const FILE_KEY: Record<Kind, string> = {
  account: "accounts",
  order: "orders",
  contract: "contracts",
  contractver: "contractVersions",
  asset: "assets",
  amendment: "amendments",
  task: "tasks",
  note: "notes",
  obligation: "obligations",
  flow: "flows",
  objdef: "customObjects",
  objrec: "customRecords",
  navcfg: "navigation",
  report: "reports",
  dashboard: "dashboards",
  access: "access",
  permset: "permissionSets",
};

/** GET /api/v1/export: everything in this demo session as one JSON document. Live records only. */
export const exportEndpoint = defineEndpoint({
  name: "export.all",
  method: "GET",
  path: "/api/v1/export",
  output: exportAll,
  async run(ctx) {
    const lists = await Promise.all(KINDS.map((k) => listRecords<{ createdAt: string }>(ctx, k)));
    const records = Object.fromEntries(KINDS.map((k, i) => [FILE_KEY[k], lists[i]]));
    const counts = Object.fromEntries(KINDS.map((k, i) => [FILE_KEY[k], lists[i]!.length]));
    return json({
      exportedAt: new Date().toISOString(),
      notice: "Sample app with fictional data. Not affiliated with any employer or vendor.",
      counts,
      records,
    });
  },
});
