import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { ADMIN_COOKIE_NAME, verifyAdminToken } from "@/lib/admin-auth";
import LoginForm from "./LoginForm";

export const dynamic = "force-dynamic";

export default async function AdminLoginPage() {
  const store = await cookies();
  if (verifyAdminToken(store.get(ADMIN_COOKIE_NAME)?.value)) {
    redirect("/admin");
  }
  return <LoginForm />;
}
