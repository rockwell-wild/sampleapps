import type { ManualTask } from "./types";

/**
 * The text of a reminder. The server stores it on the task and the UI shows the same text as a preview
 * first. Nothing is ever sent: this demo has no mail transport.
 */
export function reminderEmail(
  task: Pick<ManualTask, "title" | "dueDate">,
  to: { name: string; email: string },
  note?: string,
) {
  const due = task.dueDate ? ` It is due ${task.dueDate}.` : "";
  return {
    to: `${to.name} <${to.email}>`,
    subject: `Reminder: ${task.title}`,
    body: [
      `Hi ${to.name.split(" ")[0]},`,
      `A reminder about "${task.title}".${due}`,
      ...(note ? [note] : []),
      "Thanks,\nQuote-to-Cash demo",
    ].join("\n\n"),
  };
}
