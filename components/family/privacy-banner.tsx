"use client";

import { useState } from "react";
import { ShieldCheck, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { useFamily } from "@/lib/family/store";

export function PrivacyBanner() {
  const persistent = useFamily((s) => s.persistent);
  const clearEverything = useFamily((s) => s.clearEverything);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <section
      aria-labelledby="privacy-h"
      className="rounded-lg border border-border bg-muted p-4"
      data-testid="privacy-banner"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex max-w-3xl flex-col gap-2 text-sm">
          <h2 id="privacy-h" className="flex items-center gap-2 text-base font-semibold">
            <ShieldCheck className="size-5" aria-hidden="true" /> Your data stays in your browser
          </h2>
          <p>
            Everything you type here is stored only on this device (in your browser&apos;s
            IndexedDB). Nothing you enter is sent to a server, and there are no accounts. Import,
            export, search and layout all run locally.
          </p>
          <p className="font-medium" data-testid="sensitive-notice">
            Please do not enter sensitive personal information, such as details of living people who
            have not agreed, children, government ID numbers, or health data. Use made-up or minimal
            details.
          </p>
          {!persistent ? (
            <p role="status" className="text-[var(--warning)]">
              Your browser is blocking local storage, so this tree will be lost when you close or
              reload the tab. Export a file to keep it.
            </p>
          ) : null}
        </div>
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          <Trash2 className="size-4" aria-hidden="true" /> Clear all my data
        </Button>
      </div>
      <Dialog open={open} onClose={() => setOpen(false)} title="Clear all my data?">
        <p className="text-sm text-muted-foreground">
          This permanently deletes the tree, photos and settings saved in this browser. Export a
          file first if you want to keep a copy. This cannot be undone.
        </p>
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              await clearEverything();
              setBusy(false);
              setOpen(false);
            }}
          >
            Delete everything
          </Button>
        </div>
      </Dialog>
    </section>
  );
}
