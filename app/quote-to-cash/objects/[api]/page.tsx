import { ObjectList } from "@/components/q2c/objects/object-list";

export const metadata = { title: "Records | Quote-to-Cash" };

export default async function Page({ params }: PageProps<"/quote-to-cash/objects/[api]">) {
  const { api } = await params;
  return <ObjectList api={api} />;
}
