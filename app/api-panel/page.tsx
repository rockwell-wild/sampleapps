import type { Metadata } from "next";
import { PopoutPanel } from "@/components/q2c/api-panel/popout-panel";

export const metadata: Metadata = { title: "API calls", robots: { index: false, follow: false } };

export default function Page() {
  return <PopoutPanel />;
}
