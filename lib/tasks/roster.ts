/** The demo team a task can be assigned to. Fictional people at the fictional seller, under .example. */
export const ROSTER = [
  { name: "Priya Raman", role: "Finance", email: "priya.raman@fernvale.example" },
  { name: "Marcus Oyelaran", role: "Legal", email: "marcus.oyelaran@fernvale.example" },
  { name: "Elena Voss", role: "Deal desk", email: "elena.voss@fernvale.example" },
  { name: "Tomas Brandt", role: "Customer success", email: "tomas.brandt@fernvale.example" },
  { name: "Aiko Sato", role: "Account manager", email: "aiko.sato@fernvale.example" },
] as const;

export type AssigneeName = (typeof ROSTER)[number]["name"];
export const ASSIGNEE_NAMES = ROSTER.map((r) => r.name) as [AssigneeName, ...AssigneeName[]];
export const findAssignee = (name: string | null | undefined) =>
  ROSTER.find((r) => r.name === name) ?? null;
