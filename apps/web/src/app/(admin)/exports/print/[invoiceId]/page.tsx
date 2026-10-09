import { formatJobDate } from "@rariro/domain";
import { getInvoiceForExport } from "@/app/actions/invoices";
import { InvoiceBody } from "@/components/invoice-body";
import { notFound } from "next/navigation";
import { PrintActions } from "./print-actions";

export default async function ExportPrintPage({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  const { invoice, error } = await getInvoiceForExport(invoiceId);
  if (!invoice) notFound();

  const title = invoice.title ?? `${formatJobDate(invoice.job_date)} · ${invoice.trip_reference ?? "Invoice"}`;
  const partnerRole = invoice.owner_role === "driver" ? "passenger" : "driver";

  return (
    <div className="mx-auto max-w-2xl bg-white px-6 py-8 text-black">
      <PrintActions />
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <p className="text-xs tracking-[0.2em] text-[#c44b3c]">RARIRO OPS</p>
      <h1 className="mt-2 text-2xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-neutral-600">
        Invoice for {invoice.owner_name} ({invoice.owner_role})
      </p>
      <InvoiceBody events={invoice.events} expenses={invoice.expenses} noExpenses={invoice.no_expenses} variant="print" />
      <p className="mt-10 border-t border-black/20 pt-4 text-sm text-neutral-700">
        {partnerRole === "passenger" ? "Passenger" : "Driver"} in this car: {invoice.counterpart_name ?? "—"}
      </p>
    </div>
  );
}
