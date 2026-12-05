export const LINK_KINDS = ["account", "order", "contract", "asset", "amendment"] as const;
export type LinkKind = (typeof LINK_KINDS)[number];

export interface TaskLink {
  kind: LinkKind;
  id: string;
}

export type TaskEventType = "assigned" | "reminded";

/** Something that happened to a task after it was created. Newest last. */
export interface TaskEvent {
  at: string;
  type: TaskEventType;
  /** "Assigned to Priya Raman", "Reminder to Priya Raman", and so on. */
  title: string;
  detail?: string;
}

/** A task the user wrote. Stored per session. Older records lack `assignee` and `events`. */
export interface ManualTask {
  id: string;
  title: string;
  /** Set by the store on every write; absent on tasks saved before it was (read as 1). */
  rev?: number;
  note: string;
  /** ISO date (YYYY-MM-DD) or null. */
  dueDate: string | null;
  status: "open" | "done";
  link: TaskLink | null;
  /** A name from the demo roster, or null. */
  assignee?: string | null;
  events?: TaskEvent[];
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
  assignee?: { name: string; role: string; email: string } | null;
  events?: TaskEvent[];
  /** The customer account the linked record belongs to, so its contact can be edited from the task. */
  accountId?: string | null;
  /** Manual tasks: the version, for an optional `rev` check on the next edit. */
  rev?: number;
}

export const MAX_TASKS = 100;
export const MAX_REMINDERS_PER_TASK = 10;
export const MAX_TASK_EVENTS = 50;
