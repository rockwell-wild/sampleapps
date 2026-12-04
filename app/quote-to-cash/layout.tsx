import { QtcShell } from "@/components/q2c/shell";

// The Content-Security-Policy nonce is minted per request (proxy.ts), so these pages render per request.
export const dynamic = "force-dynamic";

export default function QuoteToCashLayout({ children }: { children: React.ReactNode }) {
  return <QtcShell>{children}</QtcShell>;
}
