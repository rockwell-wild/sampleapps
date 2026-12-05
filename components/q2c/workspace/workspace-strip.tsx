"use client";

import { Users } from "lucide-react";
import { useWorkspace } from "./use-workspace";

/** One line under the top bar while the workspace is shared: who else is here right now. */
export function WorkspaceStrip() {
  const { shared, peers } = useWorkspace();
  if (!shared) return null;
  const names = [...new Set(peers.map((p) => p.name))];
  return (
    <div
      role="status"
      data-testid="workspace-strip"
      className="flex items-center gap-2 border-b border-border bg-muted px-4 py-1.5 text-sm sm:px-6"
    >
      <Users aria-hidden className="size-4 shrink-0" />
      <span>
        Shared workspace.{" "}
        {names.length > 0
          ? `Also here on another device: ${names.join(", ")}.`
          : "No other device is open right now."}
      </span>
    </div>
  );
}
