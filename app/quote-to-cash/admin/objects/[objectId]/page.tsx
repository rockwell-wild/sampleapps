import { ObjectDetail } from "@/components/q2c/admin/object-detail";

export const metadata = { title: "Object" };

export default async function Page({
  params,
}: PageProps<"/quote-to-cash/admin/objects/[objectId]">) {
  const { objectId } = await params;
  return <ObjectDetail objectId={objectId} />;
}
