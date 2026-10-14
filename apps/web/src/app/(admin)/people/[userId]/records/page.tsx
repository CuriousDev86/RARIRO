import { displayInvoiceTitle } from "@rariro/domain";
import { listInvoicesForOwner, paymentProfilesFor } from "@/app/actions/invoices";
import { InvoiceBody } from "@/components/invoice-body";
import { PaymentBlock } from "@/components/payment-block";
import { invoiceSeatPayment } from "@/lib/invoice-duty";
import type { Metadata } from "next";
import { RecordsActions } from "./records-actions";

const statusText: Record<string, string> = {
  draft: "Draft — not sent",
  returned: "Returned — not resent",
  in_review: "In review",
  accepted: "Accepted — not yet printed",
  exported: "Printed / paid",
};

function recordsTitle(name: string | null): string {
  return `${name ?? "Person"} — all reports`;
}

export async function generateMetadata({ params }: { params: Promise<{ userId: string }> }): Promise<Metadata> {
  const { userId } = await params;
  const { ownerName } = await listInvoicesForOwner(userId);
  return { title: recordsTitle(ownerName) };
}

export default async function PersonRecordsPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const { invoices, ownerName, error } = await listInvoicesForOwner(userId);
  const profiles = await paymentProfilesFor(invoices);
  const live = profiles.find((p) => p.id === userId) ?? null;
  const title = recordsTitle(ownerName);

  return (
    <div className="invoice-sheet mx-auto max-w-2xl bg-white px-6 py-8 text-black">
      <RecordsActions fileTitle={title} count={invoices.length} />
      {error ? <p className="text-sm text-red-700 print:hidden">{error}</p> : null}
      <p className="text-xs tracking-[0.2em] text-[#c44b3c]">RARIRO OPS</p>
      <h1 className="mt-2 text-2xl font-semibold">{title}</h1>
      <p className="mt-1 text-sm text-neutral-700">
        {invoices.length} report{invoices.length === 1 ? "" : "s"} · saved {new Date().toLocaleDateString("en-GB")}
      </p>

      {invoices.map((invoice, index) => {
        const reportTitle = displayInvoiceTitle(invoice.title, {
          jobDate: invoice.job_date,
          leg: invoice.trip_leg,
          reference: invoice.trip_reference,
          route: invoice.route,
        });
        const partnerRole = invoice.owner_role === "driver" ? "Passenger" : "Driver";
        return (
          <section key={invoice.id} className={index === 0 ? "mt-10" : "mt-10 break-before-page"}>
            <h2 className="text-lg font-semibold">{reportTitle}</h2>
            <p className="text-xs uppercase tracking-wide text-neutral-600">
              {statusText[invoice.status] ?? invoice.status}
              {invoice.status === "exported" && invoice.exported_at
                ? ` ${new Date(invoice.exported_at).toLocaleDateString("en-GB")}`
                : ""}
              {invoice.origin === "admin" ? " · filed by admin" : ""}
            </p>
            {invoice.route ? <p className="mt-1 text-sm text-neutral-700">{invoice.route}</p> : null}
            <p className="mt-2 text-sm text-neutral-600">
              {invoice.owner_name} ({invoice.owner_role === "driver" ? "Driver" : "Passenger"}) · {partnerRole} in this car:{" "}
              {invoice.counterpart_name ?? "—"}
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
            <PaymentBlock
              pay={invoiceSeatPayment(invoice)}
              person={invoice.printed_payment ?? live}
              ownerRole={invoice.owner_role}
            />
          </section>
        );
      })}
    </div>
  );
}
