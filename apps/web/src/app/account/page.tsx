import { redirect } from "next/navigation";
import { requireSession } from "../../lib/auth-server";

export default async function AccountPage() {
  const { role } = await requireSession();
  redirect("/account/" + role);
}
