import { ReportBuilder } from "@/components/q2c/reports/report-builder";

export const metadata = { title: "Report | Quote-to-Cash" };

export default async function Page({
  params,
  searchParams,
}: PageProps<"/quote-to-cash/reports/[id]">) {
  const [{ id }, q] = await Promise.all([params, searchParams]);
  const one = (v: string | string[] | undefined) => (typeof v === "string" ? v : null);
  return <ReportBuilder key={id} id={id} source={one(q.source)} drill={one(q.g)} />;
}
