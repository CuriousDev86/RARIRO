import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "RARIRO OPS",
  description: "Invoice operations for security transit teams",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen antialiased">{children}</body>
    </html>
  );
}
