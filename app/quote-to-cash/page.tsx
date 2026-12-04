import { DashboardView } from "@/components/q2c/dashboard-view";

export const metadata = { title: "Overview | Quote-to-Cash" };

export default async function Page({ searchParams }: PageProps<"/quote-to-cash">) {
  const q = await searchParams;
  const d =
    typeof q.d === "string" && /^(?:std_[a-z_]{2,30}|dsh_[a-z0-9]{8})$/.test(q.d)
      ? q.d
      : "std_sales";
  return <DashboardView key={d} initialId={d} startEditing={q.edit === "1"} />;
}
