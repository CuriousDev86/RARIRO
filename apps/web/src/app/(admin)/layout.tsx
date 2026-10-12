import { APP_NAME } from "@rariro/domain";
import { redirect } from "next/navigation";
import { AdminLiveRefresh } from "@/components/admin-live-refresh";
import { AdminNav } from "@/components/admin-nav";
import { requireAdmin } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  try {
    await requireAdmin();
  } catch {
    redirect("/login");
  }

  return (
    <div className="admin-shell min-h-screen">
      <header className="admin-top flex items-center justify-between border-b border-[#243041] px-6 py-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c44b3c]">{APP_NAME}</p>
          <p className="text-sm text-[#8b9aab]">Admin</p>
        </div>
        <AdminNav />
      </header>
      <AdminLiveRefresh />
      <div className="admin-main px-6 py-8">{children}</div>
    </div>
  );
}
