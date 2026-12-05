import { Suspense } from "react";
import { JoinView } from "@/components/q2c/workspace/join-view";

export const metadata = { title: "Join a workspace" };

export default function Page() {
  return (
    <Suspense>
      <JoinView />
    </Suspense>
  );
}
