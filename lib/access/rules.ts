/**
 * Which permission each API endpoint needs, by endpoint name. `null` means the endpoint is open to every
 * profile; `"dynamic"` means the handler checks inside because the answer depends on the record kind.
 * Fail closed: an endpoint missing here is refused for everyone except a System Administrator, and a unit
 * test lists every endpoint so a new one cannot slip through unmapped.
 */
export type Rule = string | null | "dynamic";

export const RULES: Record<string, Rule> = {
  // Always open: reading what the app is, the Run as switch itself, and the way back to a clean session.
  "session.get": null,
  "session.reset": null,
  "access.get": null,
  "access.put": null,
  // Sharing a workspace with another device is the visitor's own demo plumbing, like Run as.
  "workspace.status": null,
  "workspace.share": null,
  "workspace.join": null,
  "workspace.leave": null,
  "catalog.search": null,
  "catalog.get": null,
  "catalog.configure": null,
  "pricing.quote": null,
  "admin.navigation.get": null,
  "chat.status": null,
  "chat.history": null,
  "chat.clear": null,
  "chat.getAction": null,
  // The visitor's own run traces, read back from their session like the history.
  "chat.getRun": null,
  "chat.decideAction": null,
  // A pasted deal request is a session-private draft, like a chat action. Building it into an order goes
  // through the order endpoints, which check order:create and order:edit as usual.
  "dealdesk.getRequest": null,
  "dealdesk.reviseRequest": null,
  // A hand-off link is the capability: it names one order in a connected agent's workspace. Applying the
  // discount runs the order line handler there, which checks order:edit as usual.
  "dealdesk.getHandoff": null,
  "dealdesk.applyHandoff": null,
  "dealdesk.openHandoff": null,

  "accounts.list": "account:read",
  "accounts.get": "account:read",
  "accounts.create": "account:create",
  "accounts.patch": "account:edit",
  "accounts.regenerate": "account:edit",
  "accounts.delete": "account:delete",

  "orders.list": "order:read",
  "orders.get": "order:read",
  "orders.create": "order:create",
  "orders.addLine": "order:edit",
  "orders.adjustLine": "order:edit",
  "orders.removeLine": "order:edit",
  "orders.addLinesBatch": "order:edit",
  "orders.editLinesBatch": "order:edit",
  "orders.removeLinesBatch": "order:edit",
  "orders.arrange": "order:edit",
  "orders.finalize": "order:edit",
  "orders.pricePlan": "order:read",
  "orders.approval": "dynamic",
  "orders.syncPreview": "order:read",
  "orders.sync": "order:edit",
  "orders.delete": "order:delete",

  "contracts.list": "contract:read",
  "contracts.get": "contract:read",
  "contracts.getVersion": "contract:read",
  "contracts.create": "contract:create",
  "contracts.renew": "contract:create",
  "contracts.saveDocument": "contract:edit",
  "contracts.transition": "contract:edit",
  "contracts.invite": "contract:edit",
  "contracts.suggestEdit": "contract:edit",
  "contracts.resolveChange": "contract:edit",
  "contracts.sign": "contract:edit",
  "contracts.approval": "contract:read",
  "contracts.delete": "contract:delete",

  "assets.list": "asset:read",
  "assets.get": "asset:read",

  "amendments.list": "amendment:read",
  "amendments.get": "amendment:read",
  "amendments.create": "amendment:create",
  "amendments.patch": "amendment:edit",
  "amendments.createContract": "amendment:edit",

  "obligations.list": "obligation:read",
  "obligations.create": "obligation:create",
  "obligations.patch": "obligation:edit",
  "obligations.delete": "obligation:delete",

  "tasks.list": "task:read",
  "tasks.create": "task:create",
  "tasks.patch": "task:edit",
  "tasks.remind": "task:edit",
  "tasks.delete": "task:delete",
  "notes.list": "dynamic",
  "notes.create": "dynamic",
  "notes.delete": "task:delete",

  "objects.list": "record:read",
  "objects.get": "record:read",
  "objects.records.list": "record:read",
  "objects.records.get": "record:read",
  "objects.records.create": "record:create",
  "objects.records.patch": "record:edit",
  "objects.records.delete": "record:delete",
  "objects.create": "setup:manage",
  "objects.patch": "setup:manage",
  "objects.delete": "setup:manage",

  "reports.sources": "report:read",
  "reports.list": "report:read",
  "reports.get": "report:read",
  "reports.run": "report:read",
  "reports.run_saved": "report:read",
  "reports.create": "report:create",
  "reports.patch": "report:edit",
  "reports.delete": "report:delete",
  "dashboards.list": "dashboard:read",
  "dashboards.get": "dashboard:read",
  "dashboards.run": "dashboard:read",
  "dashboards.create": "dashboard:create",
  "dashboards.patch": "dashboard:edit",
  "dashboards.delete": "dashboard:delete",

  "flows.list": "obligation:read",
  "flows.create": "setup:manage",
  "flows.patch": "setup:manage",
  "flows.delete": "setup:manage",
  "flows.starter": "setup:manage",
  "admin.navigation.put": "setup:manage",
  "admin.navigation.reset": "setup:manage",
  "access.permsets.list": "setup:manage",
  "access.permsets.create": "setup:manage",
  "access.permsets.patch": "setup:manage",
  "access.permsets.delete": "setup:manage",
  "samples.load": "setup:manage",
  "webhooks.list": "setup:manage",

  "records.transfer": "records:edit_all",
  "export.all": "data:export",
  "bin.list": "data:recycle",
  "bin.restore": "data:recycle",
  "bin.purge": "data:recycle",
  "bin.empty": "data:recycle",

  // These look across record types, so the handler filters or checks per kind.
  "search.query": "dynamic",
  "related.list": "dynamic",
  "activity.list": "dynamic",
};
