import { carSeatLabel, displayInvoiceTitle, formatJobDate } from "@rariro/domain";
import { getCarLegInvoices, getPaymentProfiles, type InvoiceListItem } from "@/app/actions/invoices";
import { CarLegBody, crewLine } from "@/components/car-leg-body";
import { CarPaymentBlock } from "@/components/payment-block";
import { invoiceSeatPayment } from "@/lib/invoice-duty";
import { PrintActions } from "../../../print/[invoiceId]/print-actions";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

function legTitle(inv: InvoiceListItem): string {
  return displayInvoiceTitle(inv.title, {
    jobDate: inv.job_date,
    leg: inv.trip_leg,
    reference: inv.trip_reference,
    route: inv.route,
  });
}

function fileTitle(invoices: InvoiceListItem[]): string {
  const lead = invoices[0];
  if (!lead) return "Transit report";
  return `${legTitle(lead)} · ${invoices.map((i) => i.owner_name).join(" ")}`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ tripId: string; carPosition: string }>;
}): Promise<Metadata> {
  const { tripId, carPosition } = await params;
  const { invoices } = await getCarLegInvoices(tripId, carPosition);
  return { title: fileTitle(invoices) };
}

export default async function CarLegPrintPage({
  params,
}: {
  params: Promise<{ tripId: string; carPosition: string }>;
}) {
  const { tripId, carPosition } = await params;
  const { invoices, ready, error } = await getCarLegInvoices(tripId, carPosition);
  if (!invoices.length) notFound();
  const lead = invoices[0];
  const profiles = await getPaymentProfiles(invoices.map((i) => i.owner_id ?? ""));
  const profileById = Object.fromEntries(profiles.map((p) => [p.id, p]));

  return (
    <div className="invoice-sheet mx-auto max-w-2xl bg-white px-6 py-8 text-black">
      <PrintActions
        invoiceIds={invoices.map((i) => i.id)}
        ready={ready}
        waitingNote="This is a preview. Accept both reports in this car on Invoices first."
        fileTitle={fileTitle(invoices)}
      />
      {error ? <p className="text-sm text-red-700 print:hidden">{error}</p> : null}
      <p className="text-xs tracking-[0.2em] text-[#c44b3c]">RARIRO OPS</p>
      <h1 className="mt-2 text-2xl font-semibold">Transit report</h1>
      <p className="mt-1 text-sm text-neutral-700">{legTitle(lead)}</p>
      <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-neutral-600">Date</dt>
        <dd>{formatJobDate(lead.job_date)}</dd>
        <dt className="text-neutral-600">Reference</dt>
        <dd>{lead.trip_reference ?? "—"}</dd>
        <dt className="text-neutral-600">Route</dt>
        <dd>{lead.route ?? "—"}</dd>
        <dt className="text-neutral-600">Car</dt>
        <dd>
          {carSeatLabel(carPosition)} · Leg {lead.trip_leg ?? "—"}
        </dd>
      </dl>
      <p className="mt-3 text-sm font-medium">{crewLine(invoices)}</p>
      <h2 className="mt-8 text-lg font-semibold">Schedule</h2>
      <CarLegBody invoices={invoices} variant="print" />
      <CarPaymentBlock
        seats={invoices.map((inv) => ({
          pay: invoiceSeatPayment(inv),
          person: (inv.owner_id && profileById[inv.owner_id]) || null,
          ownerRole: inv.owner_role,
        }))}
      />
    </div>
  );
}
