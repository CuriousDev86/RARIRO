import { APP_NAME } from "@rariro/domain";
import Link from "next/link";

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-[#243041] px-6 py-4">
        <div>
          <p className="text-xs tracking-[0.2em] text-[#c44b3c]">{APP_NAME}</p>
          <p className="text-sm text-[#8b9aab]">Admin</p>
        </div>
        <nav className="flex gap-6 text-sm">
          <Link href="/invoices">Invoices</Link>
          <Link href="/people">People</Link>
          <Link href="/exports">Exports</Link>
        </nav>
      </header>
      <div className="px-6 py-8">{children}</div>
    </div>
  );
}
