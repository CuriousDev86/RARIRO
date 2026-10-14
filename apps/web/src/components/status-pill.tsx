const tones: Record<string, string> = {
  pending_accept: "bg-[#3a1c18] text-[#f0a090]",
  accepted: "bg-[#2a2418] text-[#e0c070]",
  live: "bg-[#173322] text-[#7dcca0]",
  completed: "bg-[#173322] text-[#7dcca0]",
  forfeited: "bg-[#2a2f38] text-[#8b9aab]",
  released: "bg-[#2a2f38] text-[#8b9aab]",
  closed: "bg-[#173322] text-[#7dcca0]",
  open: "bg-[#1c2838] text-[#8eb4e0]",
  draft: "bg-[#2a2f38] text-[#8b9aab]",
  in_review: "bg-[#1c2838] text-[#8eb4e0]",
  returned: "bg-[#3a1c18] text-[#f0a090]",
  invoice_accepted: "bg-[#173322] text-[#7dcca0]",
  exported: "bg-[#173322] text-[#7dcca0]",
  empty: "bg-[#2a2f38] text-[#8b9aab]",
  custom: "bg-[#1c2838] text-[#8eb4e0]",
  admin_invoice: "bg-[#2a2418] text-[#e0c070]",
  waiting_shift: "bg-[#2a2418] text-[#e0c070]",
  files_separately: "bg-[#3a1c18] text-[#f0a090]",
};

const labels: Record<string, string> = {
  pending_accept: "To accept",
  accepted: "Accepted",
  live: "Live",
  completed: "Completed",
  forfeited: "Forfeited",
  released: "Retracted",
  closed: "Completed",
  open: "Open",
  draft: "Draft",
  in_review: "In review",
  returned: "Returned — needs update",
  invoice_accepted: "Accepted",
  exported: "Exported",
  custom: "Custom",
  admin_invoice: "Admin",
  waiting_shift: "Waiting for remaining legs",
  files_separately: "Filed separately",
};

export function StatusPill({ status, kind = "assignment" }: { status: string; kind?: "assignment" | "invoice" }) {
  const key = kind === "invoice" && status === "accepted" ? "invoice_accepted" : status;
  const cls = tones[key] ?? "bg-[#2a2f38] text-[#8b9aab]";
  const label = labels[key] ?? status.replaceAll("_", " ");
  return <span className={`inline-block rounded-md px-2 py-0.5 text-xs font-semibold uppercase tracking-wide ${cls}`}>{label}</span>;
}
