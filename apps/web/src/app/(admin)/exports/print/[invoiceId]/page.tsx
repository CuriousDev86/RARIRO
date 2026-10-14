import { displayInvoiceTitle } from "@rariro/domain";
import { getInvoiceForExport, getPaymentProfiles } from "@/app/actions/invoices";
import { InvoiceBody } from "@/components/invoice-body";
import { PaymentBlock } from "@/components/payment-block";
import { invoiceSeatPayment } from "@/lib/invoice-duty";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PrintActions } from "./print-actions";

export async function generateMetadata({ params }: { params: Promise<{ invoiceId: string }> }): Promise<Metadata> {
  const { invoiceId } = await params;
  const { invoice } = await getInvoiceForExport(invoiceId);
  if (!invoice) return { title: "Invoice" };
  return {
    title: displayInvoiceTitle(invoice.title, {
      jobDate: invoice.job_date,
      leg: invoice.trip_leg,
      reference: invoice.trip_reference,
      route: invoice.route,
    }),
  };
}

export default async function ExportPrintPage({ params }: { params: Promise<{ invoiceId: string }> }) {
  const { invoiceId } = await params;
  const { invoice, error } = await getInvoiceForExport(invoiceId);
  if (!invoice) notFound();
  const [person] = await getPaymentProfiles(invoice.owner_id ? [invoice.owner_id] : []);

  const title = displayInvoiceTitle(invoice.title, {
    jobDate: invoice.job_date,
    leg: invoice.trip_leg,
    reference: invoice.trip_reference,
    route: invoice.route,
  });
  const partnerRole = invoice.owner_role === "driver" ? "passenger" : "driver";

  return (
    <div className="invoice-sheet mx-auto max-w-2xl bg-white px-6 py-8 text-black">
      <PrintActions invoiceId={invoiceId} fileTitle={title} />
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <p className="text-xs tracking-[0.2em] text-[#c44b3c]">RARIRO OPS</p>
      <h1 className="mt-2 text-2xl font-semibold">{title}</h1>
      {invoice.route ? <p className="mt-1 text-sm text-neutral-700">{invoice.route}</p> : null}
      <p className="mt-2 text-sm text-neutral-600">
        Invoice for {invoice.owner_name} ({invoice.owner_role === "driver" ? "Driver" : "Passenger"})
      </p>
      <InvoiceBody
        events={invoice.events}
        expenses={invoice.expenses}
        noExpenses={invoice.no_expenses}
        hourlyRate={invoice.hourly_rate}
        includeHomeBase={invoice.include_home_base !== false}
        firstMovement={invoice.first_movement !== false}
        paidUntilOccurredAt={invoice.paid_until_occurred_at}
        variant="print"
      />
      <p className="mt-10 border-t border-black/20 pt-4 text-sm text-neutral-700">
        {partnerRole === "passenger" ? "Passenger" : "Driver"} in this car: {invoice.counterpart_name ?? "—"}
      </p>
      <PaymentBlock pay={invoiceSeatPayment(invoice)} person={person} ownerRole={invoice.owner_role} />
    </div>
  );
}
