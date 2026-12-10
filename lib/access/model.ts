/**
 * Permission model shared by the server (enforcement) and the browser (hiding what cannot be done).
 * A permission is "<resource>:<action>". Profiles are fixed and live in code; permission sets are
 * the visitor's own bundles of extra permissions that stack on top of a profile.
 */

export const RESOURCES = {
  account: "Accounts",
  order: "Orders",
  contract: "Contracts",
  asset: "Assets",
  amendment: "Amendments",
  obligation: "Obligations",
  task: "Tasks and notes",
  record: "Custom object records",
  report: "Reports",
  dashboard: "Dashboards",
} as const;
export type Resource = keyof typeof RESOURCES;

export const ACTIONS = ["read", "create", "edit", "delete"] as const;
export type Action = (typeof ACTIONS)[number];

/** Permissions that are not about one record type. */
export const SPECIALS = {
  "order:approve": "Approve discounts and contracts",
  "data:export": "Export all data",
  "data:recycle": "Use the recycle bin",
  "setup:manage": "Setup: objects, navigation, workflows, access",
  "records:edit_all": "Edit and delete records owned by other people",
} as const;
export type Special = keyof typeof SPECIALS;

const crud = (r: Resource): string[] => ACTIONS.map((a) => `${r}:${a}`);
export const CRUD_PERMISSIONS = (Object.keys(RESOURCES) as Resource[]).flatMap(crud);
export const ALL_PERMISSIONS: string[] = [...CRUD_PERMISSIONS, ...Object.keys(SPECIALS)];
const ALL = new Set(ALL_PERMISSIONS);
export const isPermission = (p: string) => ALL.has(p);

export interface Profile {
  id: string;
  label: string;
  description: string;
  permissions: string[];
}

const read = (...r: Resource[]) => r.map((x) => `${x}:read`);
const rw = (...r: Resource[]) => r.flatMap((x) => [`${x}:read`, `${x}:create`, `${x}:edit`]);
const every = (...r: Resource[]) => r.flatMap(crud);
const BUSINESS: Resource[] = [
  "account",
  "order",
  "contract",
  "asset",
  "amendment",
  "obligation",
  "task",
  "record",
];

export const PROFILES: Profile[] = [
  {
    id: "admin",
    label: "System Administrator",
    description: "Everything, including setup.",
    permissions: ALL_PERMISSIONS,
  },
  {
    id: "manager",
    label: "Sales Manager",
    description:
      "Works every record, approves discounts, exports and uses the recycle bin. No setup.",
    permissions: [
      ...every(...BUSINESS, "report", "dashboard"),
      "order:approve",
      "records:edit_all",
      "data:export",
      "data:recycle",
    ],
  },
  {
    id: "rep",
    label: "Sales Rep",
    description:
      "Creates and edits accounts, orders, contracts and tasks. Cannot delete, approve, export or change setup.",
    permissions: [
      ...rw("account", "order", "contract", "amendment", "task", "record"),
      ...read("asset", "obligation"),
      ...rw("report", "dashboard"),
    ],
  },
  {
    id: "support",
    label: "Customer Support",
    description:
      "Works accounts and tasks and can look at contracts and assets. Cannot see orders, amendments, obligations or custom objects, and reports only show what it can read.",
    permissions: [...rw("account", "task"), ...read("contract", "asset", "report", "dashboard")],
  },
  {
    id: "readonly",
    label: "Read Only",
    description: "Can look at everything and change nothing.",
    permissions: read(...BUSINESS, "report", "dashboard"),
  },
];

export const DEFAULT_PROFILE = "admin";

/** The people Run as can be. Each has one profile; records they create are theirs. */
export interface DemoUser {
  id: string;
  name: string;
  profile: string;
}
export const USERS: DemoUser[] = [
  { id: "u_admin", name: "Jordan Reyes", profile: "admin" },
  { id: "u_mgr", name: "Morgan Lee", profile: "manager" },
  { id: "u_rep1", name: "Avery Chen", profile: "rep" },
  { id: "u_rep2", name: "Riley Okafor", profile: "rep" },
  { id: "u_sup", name: "Sam Novak", profile: "support" },
  { id: "u_ro", name: "Dana Whitfield", profile: "readonly" },
];
export const userById = (id: string | undefined) => USERS.find((u) => u.id === id);
export const userName = (id: string | undefined) => userById(id)?.name ?? "Unassigned";
export const defaultUserFor = (profile: string): DemoUser | undefined =>
  USERS.find((u) => u.profile === profile);

/** Record types that have an owner. */
export const OWNED_KINDS = ["account", "order", "contract"] as const;
export type OwnedKind = (typeof OWNED_KINDS)[number];
export const isOwnedKind = (k: string): k is OwnedKind =>
  (OWNED_KINDS as readonly string[]).includes(k);

/** Example data is spread across the people who sell, so My records and Owner reports have something to show. */
const SELLERS = ["u_mgr", "u_rep1", "u_rep2"];
/**
 * The owner of the n-th example record of a kind: the sellers in turn, so each always owns some. (A
 * hash of the random record id left a seller with none of the sample deals about one time in eight,
 * and "My orders" then showed nothing.)
 */
export function seedOwner(n: number): string {
  return SELLERS[n % SELLERS.length]!;
}
export const profileById = (id: string) => PROFILES.find((p) => p.id === id);

export interface PermissionSet {
  id: string;
  name: string;
  description: string;
  permissions: string[];
}

export const MAX_PERMISSION_SETS = 10;
export const PERMSET_ID = /^ps_[a-z0-9]{8}$/;
export const MAX_ASSIGNED_SETS = 5;

export interface AccessState {
  profile: string;
  /** The person being run as; always one whose profile is `profile`. */
  user: string;
  sets: string[];
}
export const DEFAULT_ACCESS: AccessState = { profile: DEFAULT_PROFILE, user: "u_admin", sets: [] };

/** What a visitor running as this profile with these sets may do. Unknown ids grant nothing. */
export function effectivePermissions(
  state: Pick<AccessState, "profile" | "sets">,
  sets: Pick<PermissionSet, "id" | "permissions">[],
): Set<string> {
  const out = new Set(profileById(state.profile)?.permissions ?? []);
  for (const s of sets)
    if (state.sets.includes(s.id)) for (const p of s.permissions) if (ALL.has(p)) out.add(p);
  // Changing a record you cannot see makes no sense, so edit, create and delete imply read.
  for (const p of [...out]) {
    const [r, a] = p.split(":");
    if (r && a && r in RESOURCES && a !== "read") out.add(`${r}:read`);
  }
  return out;
}

/** The resource a report source reads from: orders and their lines are Orders, any custom object is a record. */
export function sourceResource(source: string): Resource {
  if (source.startsWith("obj:")) return "record";
  if (source === "lines") return "order";
  const map: Record<string, Resource> = {
    orders: "order",
    contracts: "contract",
    amendments: "amendment",
    assets: "asset",
    accounts: "account",
    obligations: "obligation",
  };
  return map[source] ?? "record";
}

const PHRASE: Record<Special, string> = {
  "order:approve": "approve discounts and contracts",
  "data:export": "export all data",
  "data:recycle": "use the recycle bin",
  "setup:manage": "change setup",
  "records:edit_all": "change records owned by someone else",
};
const VERB: Record<Action, string> = {
  read: "view",
  create: "create",
  edit: "edit",
  delete: "delete",
};

/** The phrase shown after "is not allowed to" when something is refused. */
export function describePermission(p: string): string {
  if (p in PHRASE) return PHRASE[p as Special];
  const [r, a] = p.split(":");
  const res = RESOURCES[r as Resource];
  return res && a && a in VERB ? `${VERB[a as Action]} ${res.toLowerCase()}` : p;
}
