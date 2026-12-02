"use client";

import { useEffect } from "react";
import { startLogSync } from "@/lib/api/log-sync";
import { PanelBody } from "./panel-body";
import { usePanel } from "./panel-store";

/** The pop-out window: a full-window panel fed by the main window over a BroadcastChannel. */
export function PopoutPanel() {
  useEffect(() => {
    void usePanel.persist.rehydrate();
    document.title = "API calls";
    return startLogSync({ role: "popout" });
  }, []);
  return (
    <main className="h-screen" aria-label="API calls">
      <PanelBody empty="Waiting for calls from the app window. Use the app and they stream in here." />
    </main>
  );
}
