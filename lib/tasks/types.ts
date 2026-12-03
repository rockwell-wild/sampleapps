export const LINK_KINDS = ["account", "order", "contract", "asset", "amendment"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export interface TaskLink {
  kind: LinkKind;
  id: string;
}

/** A task the user wrote. Stored per session. */
export interface ManualTask {
  id: string;
  title: string;
  note: string;
  /** ISO date (YYYY-MM-DD) or null. */
  dueDate: string | null;
  status: "open" | "done";
  link: TaskLink | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

/** A task as shown: either written by the user, or derived from the state of the records. */
export interface TaskItem {
  id: string;
  source: "manual" | "auto";
  title: string;
  note: string;
  dueDate: string | null;
  status: "open" | "done";
  link: (TaskLink & { label: string; href: string }) | null;
}

export const MAX_TASKS = 100;
