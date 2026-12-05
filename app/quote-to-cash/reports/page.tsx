import { ReportsList } from "@/components/q2c/reports/reports-list";

export const metadata = {
  title: "Reports",
  description: "Reports and dashboards over accounts, orders, contracts and assets.",
};

export default function Page() {
  return <ReportsList />;
}
