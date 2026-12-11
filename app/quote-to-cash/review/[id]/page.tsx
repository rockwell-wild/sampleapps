import { HandoffReview } from "@/components/q2c/dealdesk/handoff-review";

export const metadata = { title: "Agent hand-off", robots: { index: false, follow: false } };

export default async function Page({ params }: PageProps<"/quote-to-cash/review/[id]">) {
  const { id } = await params;
  return <HandoffReview id={id} />;
}
