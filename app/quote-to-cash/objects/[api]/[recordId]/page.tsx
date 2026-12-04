import { RecordDetail } from "@/components/q2c/objects/record-detail";

export const metadata = { title: "Record | Quote-to-Cash" };

export default async function Page({
  params,
}: PageProps<"/quote-to-cash/objects/[api]/[recordId]">) {
  const { api, recordId } = await params;
  return <RecordDetail api={api} recordId={recordId} />;
}
