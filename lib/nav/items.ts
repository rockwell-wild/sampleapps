/** The standard navigation items, and how an admin's configuration is applied to them. Pure. */

export type NavIcon =
  | "overview"
  | "reports"
  | "accounts"
  | "orders"
  | "catalog"
  | "contracts"
  | "assets"
  | "amendments"
  | "obligations"
  | "tasks"
  | "bin"
  | "settings"
  | "object";

export interface StandardNavItem {
  key: string;
  href: string;
  label: string;
  icon: NavIcon;
}

export const STANDARD_NAV: StandardNavItem[] = [
  { key: "overview", href: "/quote-to-cash", label: "Overview", icon: "overview" },
  { key: "reports", href: "/quote-to-cash/reports", label: "Reports", icon: "reports" },
  { key: "accounts", href: "/quote-to-cash/accounts", label: "Accounts", icon: "accounts" },
  { key: "orders", href: "/quote-to-cash/orders", label: "Orders", icon: "orders" },
  { key: "catalog", href: "/quote-to-cash/catalog", label: "Catalog", icon: "catalog" },
  { key: "contracts", href: "/quote-to-cash/contracts", label: "Contracts", icon: "contracts" },
  { key: "assets", href: "/quote-to-cash/assets", label: "Assets", icon: "assets" },
  { key: "amendments", href: "/quote-to-cash/amendments", label: "Amendments", icon: "amendments" },
  {
    key: "obligations",
    href: "/quote-to-cash/obligations",
    label: "Obligations",
    icon: "obligations",
  },
  { key: "tasks", href: "/quote-to-cash/tasks", label: "Tasks", icon: "tasks" },
  { key: "bin", href: "/quote-to-cash/bin", label: "Recycle bin", icon: "bin" },
  { key: "settings", href: "/quote-to-cash/settings", label: "Settings", icon: "settings" },
];

/** What an admin saves: an order, plus which items are hidden and any renamed labels. */
export interface NavConfig {
  /** Item keys, first to last. Keys that are missing are added at the end when resolving. */
  order: string[];
  hidden: string[];
  labels: Record<string, string>;
}

export const EMPTY_NAV: NavConfig = { order: [], hidden: [], labels: {} };
export const MAX_NAV_LABEL = 28;
/** These can be hidden but a visitor can always get back through the admin pages. */
export const PROTECTED_KEYS = ["settings"];

export interface ResolvedNavItem extends StandardNavItem {
  hidden: boolean;
  /** The label before any rename. */
  defaultLabel: string;
  custom: boolean;
}

export interface CustomNavSource {
  id: string;
  api: string;
  label: string;
  plural: string;
}

export const objectKey = (id: string) => `obj:${id}`;

/**
 * Standard items plus one item per custom object, in the saved order. Anything not mentioned in the
 * order goes at the end, so a new object or a new standard item always shows up.
 */
export function resolveNav(config: NavConfig, objects: CustomNavSource[]): ResolvedNavItem[] {
  const all: ResolvedNavItem[] = [
    ...STANDARD_NAV.map((i) => ({ ...i, hidden: false, defaultLabel: i.label, custom: false })),
    ...objects.map((o) => ({
      key: objectKey(o.id),
      href: `/quote-to-cash/objects/${o.api}`,
      label: o.plural,
      defaultLabel: o.plural,
      icon: "object" as const,
      hidden: false,
      custom: true,
    })),
  ];
  const byKey = new Map(all.map((i) => [i.key, i]));
  const seen = new Set<string>();
  const ordered: ResolvedNavItem[] = [];
  for (const k of [...config.order, ...all.map((i) => i.key)]) {
    const item = byKey.get(k);
    if (!item || seen.has(k)) continue;
    seen.add(k);
    ordered.push({
      ...item,
      label: config.labels[k]?.trim() || item.label,
      hidden: config.hidden.includes(k),
    });
  }
  return ordered;
}
