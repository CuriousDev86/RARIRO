"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "@/app/actions/auth";

const LINKS = [
  { href: "/trips", label: "Trips" },
  { href: "/invoices", label: "Invoices" },
  { href: "/people", label: "People" },
  { href: "/exports", label: "PDFs" },
] as const;

export function AdminNav() {
  const path = usePathname();
  return (
    <nav className="flex flex-wrap items-center gap-6 text-sm">
      {LINKS.map((link) => {
        const current = path === link.href || path.startsWith(`${link.href}/`);
        return (
          <Link
            key={link.href}
            href={link.href}
            className={current ? "text-[#e8eef4]" : "text-[#8b9aab]"}
            aria-current={current ? "page" : undefined}
          >
            {link.label}
          </Link>
        );
      })}
      <form action={signOut}>
        <button type="submit" className="text-[#8b9aab]">
          Log out
        </button>
      </form>
    </nav>
  );
}
