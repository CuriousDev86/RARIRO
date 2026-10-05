import { APP_NAME } from "@rariro/domain";
import Link from "next/link";
import { redirect } from "next/navigation";
import { signOut } from "@/app/actions/auth";
import { requireAdmin } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  try {
    await requireAdmin();
  } catch {
    redirect("/login");
  }

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-[#243041] px-6 py-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c44b3c]">{APP_NAME}</p>
          <p className="text-sm text-[#8b9aab]">Admin</p>
        </div>
        <nav className="flex items-center gap-6 text-sm">
          <Link href="/trips">Trips</Link>
          <Link href="/invoices">Invoices</Link>
          <Link href="/people">People</Link>
          <Link href="/exports">Exports</Link>
          <form action={signOut}>
            <button type="submit" className="text-[#8b9aab]">
              Log out
            </button>
          </form>
        </nav>
      </header>
      <div className="px-6 py-8">{children}</div>
    </div>
  );
}
