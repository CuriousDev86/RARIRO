import {
  compareShiftLegOrder,
  displayInvoiceTitle,
  formatJobDate,
  hoursFromEvents,
  pickVisibleTransitEvents,
  milesFromEvents,
  milesToKm,
  personDutyTotals,
  shiftLabel,
  sumNullable,
  timePay,
} from "@rariro/domain";
import { getShiftPersonInvoices } from "@/app/actions/invoices";
import { InvoiceBody } from "@/components/invoice-body";
import { PrintActions } from "../../../print/[invoiceId]/print-actions";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

function shiftPdfTitle(invoices: { shift_label: string | null; job_date: string | null; trip_leg: number | null; trip_reference: string | null; owner_name: string }[]) {
  const owner = invoices[0];
  if (!owner) return "Shift invoice";
  const label =
    owner.shift_label ||
    shiftLabel(
      invoices.map((i) => ({
        jobDate: i.job_date,
        leg: i.trip_leg || 1,
        reference: i.trip_reference ?? "",
      })),
    );
  return label;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ shiftId: string; ownerId: string }>;
}): Promise<Metadata> {
  const { shiftId, ownerId } = await params;
  const { invoices } = await getShiftPersonInvoices(shiftId, ownerId);
  return { title: shiftPdfTitle(invoices) };
}

function pounds(amount: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(amount);
}

function hoursMiles(inv: {
  events: { occurred_at: string | null; odometer: number | null; label: string }[];
  include_home_base?: boolean;
  first_movement?: boolean;
  paid_until_occurred_at?: string | null;
}) {
  const events = pickVisibleTransitEvents(inv.events, inv.include_home_base !== false, {
    firstMovement: inv.first_movement !== false,
  });
  return {
    hours: hoursFromEvents(
      events.map((e) => ({ occurredAt: e.occurred_at })),
      inv.include_home_base === false ? inv.paid_until_occurred_at : null,
    ),
    miles: milesFromEvents(events.map((e) => ({ odometer: e.odometer }))),
  };
}

export default async function ShiftInvoicePrintPage({
  params,
}: {
  params: Promise<{ shiftId: string; ownerId: string }>;
}) {
  const { shiftId, ownerId } = await params;
  const { invoices, ready, error } = await getShiftPersonInvoices(shiftId, ownerId);
  if (!invoices.length) notFound();

  const owner = invoices[0];
  const label =
    owner.shift_label ||
    shiftLabel(
      invoices.map((i) => ({
        jobDate: i.job_date,
        leg: i.trip_leg || 1,
        reference: i.trip_reference ?? "",
      })),
    );
  const rows = invoices
    .slice()
    .sort((a, b) => compareShiftLegOrder({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg }))
    .map((inv) => {
      const { hours, miles } = hoursMiles(inv);
      const expenseTotal = inv.no_expenses ? 0 : inv.expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
      return {
        inv,
        hours,
        miles,
        km: miles == null ? null : milesToKm(miles),
        pay: timePay(hours, inv.hourly_rate ?? null),
        expenseTotal,
      };
    });
  const totals = personDutyTotals(
    rows.map((r) => ({
      ownerKey: ownerId,
      ownerName: owner.owner_name,
      hours: r.hours,
      miles: r.miles,
    })),
  )[0];
  const totalKm = totals?.miles == null ? null : milesToKm(totals.miles);
  const payTotal = sumNullable(rows.map((r) => r.pay));
  const expenseTotal = sumNullable(rows.map((r) => r.expenseTotal)) ?? 0;

  return (
    <div className="invoice-sheet mx-auto max-w-2xl bg-white px-6 py-8 text-black">
      <PrintActions shiftId={shiftId} ownerId={ownerId} ready={ready} fileTitle={label} />
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <p className="text-xs tracking-[0.2em] text-[#c44b3c]">RARIRO OPS</p>
      <h1 className="mt-2 text-2xl font-semibold">Shift invoice</h1>
      <p className="mt-1 text-sm text-neutral-700">{label}</p>
      <p className="mt-2 text-sm text-neutral-600">
        Invoice for {owner.owner_name} ({owner.owner_role})
      </p>
      <table className="mt-6 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-black/20 text-left">
            <th className="py-2 font-medium">Leg</th>
            <th className="py-2 font-medium">Reference</th>
            <th className="py-2 font-medium">Hours</th>
            <th className="py-2 font-medium">Miles</th>
            <th className="py-2 font-medium">Km</th>
            <th className="py-2 font-medium">Time pay</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.inv.id} className="border-b border-black/10">
              <td className="py-2">
                {formatJobDate(r.inv.job_date)} · Leg {r.inv.trip_leg ?? "—"}
              </td>
              <td className="py-2">{r.inv.trip_reference ?? "—"}</td>
              <td className="py-2">{r.hours ?? "—"}</td>
              <td className="py-2">{r.miles ?? "—"}</td>
              <td className="py-2">{r.km ?? "—"}</td>
              <td className="py-2">{r.pay != null ? pounds(r.pay) : "—"}</td>
            </tr>
          ))}
          <tr className="font-medium">
            <td className="py-2" colSpan={2}>
              Shift total
            </td>
            <td className="py-2">{totals?.hours ?? "—"}</td>
            <td className="py-2">{totals?.miles ?? "—"}</td>
            <td className="py-2">{totalKm ?? "—"}</td>
            <td className="py-2">{payTotal != null ? pounds(payTotal) : "—"}</td>
          </tr>
        </tbody>
      </table>
      {expenseTotal > 0 ? <p className="mt-3 text-sm">Expenses across legs {pounds(expenseTotal)}</p> : null}
      {rows.map((r) => (
        <section key={r.inv.id} className="mt-10">
          <h2 className="text-lg font-semibold">
            {displayInvoiceTitle(r.inv.title, {
              jobDate: r.inv.job_date,
              leg: r.inv.trip_leg,
              reference: r.inv.trip_reference,
              route: r.inv.route,
            })}
          </h2>
          {r.inv.route ? <p className="mt-1 text-sm text-neutral-700">{r.inv.route}</p> : null}
          <p className="mt-2 text-sm text-neutral-600">
            Invoice for {r.inv.owner_name} ({r.inv.owner_role})
            {r.inv.counterpart_name
              ? ` · ${r.inv.owner_role === "driver" ? "Passenger" : "Driver"} in this car: ${r.inv.counterpart_name}`
              : ""}
          </p>
          <InvoiceBody
            events={r.inv.events}
            expenses={r.inv.expenses}
            noExpenses={r.inv.no_expenses}
            hourlyRate={r.inv.hourly_rate}
            includeHomeBase={r.inv.include_home_base !== false}
            firstMovement={r.inv.first_movement !== false}
            paidUntilOccurredAt={r.inv.paid_until_occurred_at}
            variant="print"
          />
        </section>
      ))}
    </div>
  );
}
