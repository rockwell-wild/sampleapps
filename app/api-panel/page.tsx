import type { Metadata } from "next";
import { shareMeta } from "@/lib/site";
import { PopoutPanel } from "@/components/q2c/api-panel/popout-panel";

export const metadata: Metadata = {
  title: "API calls",
  robots: { index: false, follow: false },
  ...shareMeta({
    title: "API calls",
    description: "A live log of the API calls the Quote-to-Cash app makes, in its own window.",
    path: "/api-panel",
  }),
};

// Rendered per request so the Content-Security-Policy nonce from proxy.ts reaches its scripts.
export const dynamic = "force-dynamic";

export default function Page() {
  return <PopoutPanel />;
}
