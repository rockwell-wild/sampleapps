import { AccountsList } from "@/components/q2c/accounts-list";

export const metadata = {
  title: "Accounts",
  description: "Customer accounts in your session, with their orders, contracts and assets.",
};

export default function Page() {
  return <AccountsList />;
}
