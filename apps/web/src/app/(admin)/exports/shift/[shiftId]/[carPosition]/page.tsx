import {
  carSeatLabel,
  compareShiftLegOrder,
  displayInvoiceTitle,
  formatJobDate,
  milesToKm,
  personDutyTotals,
  shiftLabel,
  sumNullable,
  TripRole,
} from "@rariro/domain";
import { getPaymentProfiles, getShiftCarInvoices, type InvoiceListItem } from "@/app/actions/invoices";
import { InvoiceBody } from "@/components/invoice-body";
import { PaymentBlock } from "@/components/payment-block";
import { invoiceSeatPayment, invoicesSeatPayment } from "@/lib/invoice-duty";
import { PrintActions } from "../../../print/[invoiceId]/print-actions";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

function shiftPdfTitle(
  invoices: { shift_label?: string | null; job_date: string | null; trip_leg: number | null; trip_reference: string | null }[],
  carPosition: string,
) {
  const first = invoices[0];
  if (!first) return "Shift invoice";
  const label =
    first.shift_label ||
    shiftLabel(
      invoices.map((i) => ({
        jobDate: i.job_date,
        leg: i.trip_leg || 1,
        reference: i.trip_reference ?? "",
      })),
    );
  return `${label} · ${carSeatLabel(carPosition)}`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ shiftId: string; carPosition: string }>;
}): Promise<Metadata> {
  const { shiftId, carPosition } = await params;
  const { invoices } = await getShiftCarInvoices(shiftId, carPosition);
  return { title: shiftPdfTitle(invoices, carPosition) };
}

function pounds(amount: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(amount);
}

function peopleInCar(invoices: InvoiceListItem[]) {
  const byOwner = new Map<string, InvoiceListItem[]>();
  for (const inv of invoices) {
    const key = inv.owner_id ?? inv.owner_name;
    const list = byOwner.get(key) ?? [];
    list.push(inv);
    byOwner.set(key, list);
  }
  return [...byOwner.entries()]
    .map(([ownerId, rows]) => ({
      ownerId,
      name: rows[0]?.owner_name ?? "—",
      role: rows.some((r) => r.owner_role === TripRole.Driver) ? TripRole.Driver : (rows[0]?.owner_role ?? null),
      invoices: rows
        .slice()
        .sort((a, b) => compareShiftLegOrder({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg })),
    }))
    .sort((a, b) => {
      if (a.role === TripRole.Driver && b.role !== TripRole.Driver) return -1;
      if (b.role === TripRole.Driver && a.role !== TripRole.Driver) return 1;
      return a.name.localeCompare(b.name);
    });
}

export default async function ShiftInvoicePrintPage({
  params,
}: {
  params: Promise<{ shiftId: string; carPosition: string }>;
}) {
  const { shiftId, carPosition } = await params;
  const { invoices, ready, error } = await getShiftCarInvoices(shiftId, carPosition);
  if (!invoices.length) notFound();
  const people = peopleInCar(invoices);
  const profiles = await getPaymentProfiles(people.map((p) => p.ownerId));
  const profileById = Object.fromEntries(profiles.map((p) => [p.id, p]));
  const label = shiftPdfTitle(invoices, carPosition);
  const names = people.map((p) => `${p.name} (${p.role})`).join(" · ");

  return (
    <div className="invoice-sheet mx-auto max-w-2xl bg-white px-6 py-8 text-black">
      <PrintActions shiftId={shiftId} carPosition={carPosition} ready={ready} fileTitle={label} />
      {error ? <p className="text-sm text-red-700">{error}</p> : null}
      <p className="text-xs tracking-[0.2em] text-[#c44b3c]">RARIRO OPS</p>
      <h1 className="mt-2 text-2xl font-semibold">Shift invoice</h1>
      <p className="mt-1 text-sm text-neutral-700">{label}</p>
      <p className="mt-2 text-sm text-neutral-600">{names}</p>
      {people.map((person) => {
        const rows = person.invoices.map((inv) => {
          const pay = invoiceSeatPayment(inv);
          return {
            inv,
            hours: pay.hours,
            miles: pay.miles,
            km: pay.km,
            pay: pay.timePay,
            expenseTotal: pay.expenses,
          };
        });
        const totals = personDutyTotals(
          rows.map((r) => ({
            ownerKey: person.ownerId,
            ownerName: person.name,
            hours: r.hours,
            miles: r.miles,
          })),
        )[0];
        const totalKm = totals?.miles == null ? null : milesToKm(totals.miles);
        const payTotal = sumNullable(rows.map((r) => r.pay));
        const expenseTotal = sumNullable(rows.map((r) => r.expenseTotal)) ?? 0;
        return (
          <section key={person.ownerId} className="mt-10">
            <h2 className="text-lg font-semibold">
              {person.name} ({person.role})
            </h2>
            <table className="mt-4 w-full border-collapse text-sm">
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
              <div key={r.inv.id} className="mt-8">
                <h3 className="font-medium">
                  {displayInvoiceTitle(r.inv.title, {
                    jobDate: r.inv.job_date,
                    leg: r.inv.trip_leg,
                    reference: r.inv.trip_reference,
                    route: r.inv.route,
                  })}
                </h3>
                {r.inv.route ? <p className="mt-1 text-sm text-neutral-700">{r.inv.route}</p> : null}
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
              </div>
            ))}
            <PaymentBlock
              pay={invoicesSeatPayment(person.invoices)}
              person={profileById[person.ownerId] ?? {
                id: person.ownerId,
                full_name: person.name,
                bank_account_name: null,
                bank_sort_code: null,
                bank_account_number: null,
              }}
              ownerRole={person.role}
            />
          </section>
        );
      })}
    </div>
  );
}
