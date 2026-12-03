import { apiFetch } from "@/lib/api/client";
import { useToasts } from "@/lib/q2c/toasts";

const PATH = { account: "accounts", order: "orders", contract: "contracts" } as const;

/**
 * Move several records to the recycle bin, one request each (the server decides what is allowed),
 * then offer a single Undo that restores whatever was deleted. Returns a short summary.
 */
export async function deleteMany(
  kind: keyof typeof PATH,
  items: Array<{ id: string; label: string }>,
): Promise<string> {
  const done: typeof items = [];
  let failed = 0;
  for (const it of items) {
    try {
      await apiFetch(`/api/v1/${PATH[kind]}/${it.id}`, { method: "DELETE" });
      done.push(it);
    } catch {
      failed++;
    }
  }
  if (done.length) {
    useToasts.getState().push({
      message: `${done.length} moved to the recycle bin.`,
      action: {
        label: "Undo",
        run: async () => {
          let restored = 0;
          for (const it of done) {
            try {
              await apiFetch(`/api/v1/bin/${kind}/${it.id}/restore`, { method: "POST" });
              restored++;
            } catch {
              /* already restored or gone */
            }
          }
          useToasts.getState().push({ message: `${restored} restored.` });
        },
      },
    });
  }
  return failed
    ? `${done.length} moved to the recycle bin, ${failed} could not be deleted.`
    : `${done.length} moved to the recycle bin.`;
}
