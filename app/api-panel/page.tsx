import type { Metadata } from "next";
import { PopoutPanel } from "@/components/q2c/api-panel/popout-panel";

export const metadata: Metadata = { title: "API calls", robots: { index: false, follow: false } };

// Rendered per request so the Content-Security-Policy nonce from proxy.ts reaches its scripts.
export const dynamic = "force-dynamic";

export default function Page() {
  return <PopoutPanel />;
}
