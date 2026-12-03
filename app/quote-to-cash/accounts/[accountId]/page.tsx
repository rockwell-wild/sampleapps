import { AccountView } from "@/components/q2c/account-view";

export const metadata = { title: "Account | Quote-to-Cash" };

export default async function Page({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = await params;
  return <AccountView accountId={accountId} />;
}
