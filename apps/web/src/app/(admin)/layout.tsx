import { APP_NAME } from "@rariro/domain";
import { redirect } from "next/navigation";
import { AdminNav } from "@/components/admin-nav";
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
          <p className="text-sm text-[#8b9aab]">Office</p>
        </div>
        <AdminNav />
      </header>
      <div className="px-6 py-8">{children}</div>
    </div>
  );
}
