import {
  carSeatLabel,
  displayInvoiceTitle,
  formatJobDate,
  groupCarLegs,
  milesToKm,
  shiftCarBlockNeedsAdmin,
  shiftLabel,
  sumNullable,
  TripRole,
} from "@rariro/domain";
import { getPaymentProfiles, getShiftCarInvoices, type InvoiceListItem } from "@/app/actions/invoices";
import { CarLegBody } from "@/components/car-leg-body";
import { CarPaymentBlock } from "@/components/payment-block";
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

/** Everyone who sat in this car on the shift, driver first. */
function crewInCar(invoices: InvoiceListItem[]) {
  const byOwner = new Map<string, InvoiceListItem[]>();
  for (const inv of invoices) {
    const key = inv.owner_id ?? inv.owner_name;
    byOwner.set(key, [...(byOwner.get(key) ?? []), inv]);
  }
  return [...byOwner.entries()]
    .map(([ownerId, rows]) => ({
      ownerId,
      name: rows[0]?.owner_name ?? "—",
      role: rows.some((r) => r.owner_role === TripRole.Driver) ? TripRole.Driver : TripRole.Passenger,
      invoices: rows,
    }))
    .sort((a, b) => (a.role === b.role ? a.name.localeCompare(b.name) : a.role === TripRole.Driver ? -1 : 1));
}

export default async function ShiftInvoicePrintPage({
  params,
}: {
  params: Promise<{ shiftId: string; carPosition: string }>;
}) {
  const { shiftId, carPosition } = await params;
  const { invoices, ready, blocks, error } = await getShiftCarInvoices(shiftId, carPosition);
  if (!invoices.length) notFound();
  const crew = crewInCar(invoices);
  const profiles = await getPaymentProfiles(crew.map((p) => p.ownerId));
  const profileById = Object.fromEntries(profiles.map((p) => [p.id, p]));
  const label = shiftPdfTitle(invoices, carPosition);
  const legs = groupCarLegs(invoices).map((unit) => {
    const schedule = unit.driver ?? unit.invoices[0];
    const pay = invoiceSeatPayment(schedule);
    return {
      unit,
      schedule,
      hours: pay.hours,
      miles: unit.driver ? pay.miles : null,
      timePayByOwner: Object.fromEntries(
        unit.invoices.map((inv) => [inv.owner_id ?? inv.owner_name, invoiceSeatPayment(inv).timePay]),
      ),
    };
  });
  const totalHours = sumNullable(legs.map((l) => l.hours));
  const totalMiles = sumNullable(legs.map((l) => l.miles));

  return (
    <div className="invoice-sheet mx-auto max-w-2xl bg-white px-6 py-8 text-black">
      <PrintActions
        shiftId={shiftId}
        carPosition={carPosition}
        ready={ready}
        waitingNote="This is a preview. The shift invoice prints once every leg in this car is accepted with matching hours."
        blocks={blocks.map((b) => ({ message: b.message, needsAdmin: shiftCarBlockNeedsAdmin(b) }))}
        fileTitle={label}
      />
      {error ? <p className="text-sm text-red-700 print:hidden">{error}</p> : null}
      <p className="text-xs tracking-[0.2em] text-[#c44b3c]">RARIRO OPS</p>
      <h1 className="mt-2 text-2xl font-semibold">Shift invoice</h1>
      <p className="mt-1 text-sm text-neutral-700">{label}</p>
      <p className="mt-3 text-sm font-medium">
        {crew.map((p) => `${p.role === TripRole.Driver ? "Driver" : "Passenger"}: ${p.name}`).join(" · ")}
      </p>
      <table className="mt-6 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-black/20 text-left">
            <th className="py-2 font-medium">Leg</th>
            <th className="py-2 font-medium">Reference</th>
            <th className="py-2 font-medium">Hours</th>
            <th className="py-2 font-medium">Miles</th>
            <th className="py-2 font-medium">Km</th>
            {crew.map((p) => (
              <th key={p.ownerId} className="py-2 font-medium">
                Time pay · {p.name.split(" ")[0]}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {legs.map((l) => (
            <tr key={l.unit.key} className="border-b border-black/10">
              <td className="py-2">
                {formatJobDate(l.schedule.job_date)} · Leg {l.schedule.trip_leg ?? "—"}
              </td>
              <td className="py-2">{l.schedule.trip_reference ?? "—"}</td>
              <td className="py-2">{l.hours ?? "—"}</td>
              <td className="py-2">{l.miles ?? "—"}</td>
              <td className="py-2">{l.miles == null ? "—" : milesToKm(l.miles)}</td>
              {crew.map((p) => {
                const pay = l.timePayByOwner[p.ownerId];
                return (
                  <td key={p.ownerId} className="py-2">
                    {pay != null ? pounds(pay) : "—"}
                  </td>
                );
              })}
            </tr>
          ))}
          <tr className="font-medium">
            <td className="py-2" colSpan={2}>
              Shift total
            </td>
            <td className="py-2">{totalHours ?? "—"}</td>
            <td className="py-2">{totalMiles ?? "—"}</td>
            <td className="py-2">{totalMiles == null ? "—" : milesToKm(totalMiles)}</td>
            {crew.map((p) => {
              const total = sumNullable(legs.map((l) => l.timePayByOwner[p.ownerId]));
              return (
                <td key={p.ownerId} className="py-2">
                  {total != null ? pounds(total) : "—"}
                </td>
              );
            })}
          </tr>
        </tbody>
      </table>
      {legs.map((l) => (
        <section key={l.unit.key} className="mt-10">
          <h2 className="text-lg font-semibold">
            Leg {l.schedule.trip_leg ?? "—"} ·{" "}
            {displayInvoiceTitle(l.schedule.title, {
              jobDate: l.schedule.job_date,
              leg: l.schedule.trip_leg,
              reference: l.schedule.trip_reference,
              route: l.schedule.route,
            })}
          </h2>
          {l.schedule.route ? <p className="mt-1 text-sm text-neutral-700">{l.schedule.route}</p> : null}
          <CarLegBody invoices={l.unit.invoices} variant="print" />
        </section>
      ))}
      <CarPaymentBlock
        seats={crew.map((p) => ({
          pay: invoicesSeatPayment(p.invoices),
          person: profileById[p.ownerId] ?? null,
          ownerRole: p.role,
        }))}
      />
    </div>
  );
}
