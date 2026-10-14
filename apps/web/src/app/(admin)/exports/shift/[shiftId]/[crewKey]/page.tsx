import {
  carSeatLabel,
  formatJobDate,
  milesToKm,
  shiftCarBlockNeedsAdmin,
  shiftLabel,
  sumNullable,
  TripRole,
} from "@rariro/domain";
import { getPaymentProfiles, getShiftCrewInvoices, type ShiftCrewInvoice } from "@/app/actions/invoices";
import { CarLegBody, crewLine } from "@/components/car-leg-body";
import { CarPaymentBlock } from "@/components/payment-block";
import { invoiceSeatPayment, invoicesSeatPayment } from "@/lib/invoice-duty";
import { PrintActions } from "../../../print/[invoiceId]/print-actions";
import type { Metadata } from "next";
import { notFound } from "next/navigation";

function shiftPdfTitle({ invoices, crew, names }: ShiftCrewInvoice): string {
  if (!crew || invoices.length === 0) return "Shift invoice";
  const label =
    invoices[0]?.shift_label ||
    shiftLabel(invoices.map((i) => ({ jobDate: i.job_date, leg: i.trip_leg || 1, reference: i.trip_reference ?? "" })));
  return `${label} · ${carSeatLabel(crew.firstPosition)} · ${names.join(" ")}`;
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ shiftId: string; crewKey: string }>;
}): Promise<Metadata> {
  const { shiftId, crewKey } = await params;
  return { title: shiftPdfTitle(await getShiftCrewInvoices(shiftId, crewKey)) };
}

function pounds(amount: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(amount);
}

const num = "py-2 pl-3 text-right tabular-nums whitespace-nowrap";

export default async function ShiftInvoicePrintPage({
  params,
}: {
  params: Promise<{ shiftId: string; crewKey: string }>;
}) {
  const { shiftId, crewKey } = await params;
  const result = await getShiftCrewInvoices(shiftId, crewKey);
  const { invoices, crew, names, ready, blocks, error } = result;
  if (!crew || !invoices.length) notFound();

  const legs = crew.legs.map((leg) => {
    const onLeg = invoices
      .filter((i) => i.trip_id === leg.tripId && i.car_position === leg.position)
      .sort((a, b) => Number(b.owner_role === TripRole.Driver) - Number(a.owner_role === TripRole.Driver));
    const driver = onLeg.find((i) => i.owner_role === TripRole.Driver) ?? null;
    const passenger = onLeg.find((i) => i.owner_role === TripRole.Passenger) ?? null;
    const schedule = driver ?? onLeg[0] ?? null;
    const pay = schedule ? invoiceSeatPayment(schedule) : null;
    return {
      leg,
      onLeg,
      schedule,
      hours: pay?.hours ?? null,
      miles: driver ? invoiceSeatPayment(driver).miles : null,
      driverPay: driver ? invoiceSeatPayment(driver).timePay : null,
      passengerPay: passenger ? invoiceSeatPayment(passenger).timePay : null,
    };
  });
  const totalHours = sumNullable(legs.map((l) => l.hours));
  const totalMiles = sumNullable(legs.map((l) => l.miles));
  const totalDriverPay = sumNullable(legs.map((l) => l.driverPay));
  const totalPassengerPay = sumNullable(legs.map((l) => l.passengerPay));

  const first = crew.legs[0];
  const nameOrder = [...new Set([first?.driverId, first?.passengerId, ...crew.memberIds].filter((id): id is string => Boolean(id)))];
  const nameById = Object.fromEntries(nameOrder.map((id, i) => [id, names[i] ?? "—"]));
  const members = crew.memberIds
    .map((id) => {
      const theirs = invoices.filter((i) => i.owner_id === id);
      const drove = theirs.some((i) => i.owner_role === TripRole.Driver);
      return { id, name: nameById[id] ?? theirs[0]?.owner_name ?? "—", role: drove ? TripRole.Driver : TripRole.Passenger, invoices: theirs };
    })
    .sort((a, b) => (a.id === first?.driverId ? -1 : b.id === first?.driverId ? 1 : 0));
  const seatsSwap = crew.legs.some((l) => l.driverId !== first?.driverId);
  const profiles = await getPaymentProfiles(members.map((m) => m.id));
  const profileById = Object.fromEntries(profiles.map((p) => [p.id, p]));
  const title = shiftPdfTitle(result);

  return (
    <div className="invoice-sheet mx-auto max-w-2xl bg-white px-6 py-8 text-black">
      <PrintActions
        shiftId={shiftId}
        crewKey={crewKey}
        ready={ready}
        waitingNote="This is a preview. The shift invoice prints once every leg this crew did is accepted with matching hours."
        blocks={blocks.map((b) => ({ message: b.message, needsAdmin: shiftCarBlockNeedsAdmin(b) }))}
        fileTitle={title}
      />
      {error ? <p className="text-sm text-red-700 print:hidden">{error}</p> : null}
      <p className="text-xs tracking-[0.2em] text-[#c44b3c]">RARIRO OPS</p>
      <h1 className="mt-2 text-2xl font-semibold">Shift invoice · {carSeatLabel(crew.firstPosition)} car</h1>
      <p className="mt-1 text-sm text-neutral-700">
        {invoices[0]?.shift_label ??
          shiftLabel(invoices.map((i) => ({ jobDate: i.job_date, leg: i.trip_leg || 1, reference: i.trip_reference ?? "" })))}
      </p>
      <p className="mt-3 text-sm font-medium">
        {seatsSwap
          ? `Crew: ${members.map((m) => m.name).join(" & ")} · driver changes between legs (see each leg)`
          : members.map((m) => `${m.id === first?.driverId ? "Driver" : "Passenger"}: ${m.name}`).join(" · ")}
      </p>

      <table className="mt-6 w-full border-collapse text-sm">
        <thead>
          <tr className="border-b border-black/30 text-left align-bottom">
            <th className="py-2 pr-3 font-medium">Leg</th>
            <th className={`${num} font-medium`}>Hours</th>
            <th className={`${num} font-medium`}>Miles</th>
            <th className={`${num} font-medium`}>Km</th>
            <th className={`${num} font-medium`}>Driver pay</th>
            <th className={`${num} font-medium`}>Passenger pay</th>
          </tr>
        </thead>
        <tbody>
          {legs.map((l) => (
            <tr key={`${l.leg.tripId}-${l.leg.carId}`} className="border-b border-black/10 align-top">
              <td className="py-2 pr-3">
                <p>
                  {formatJobDate(l.leg.jobDate)} · Leg {l.leg.leg}
                </p>
                <p className="text-xs text-neutral-600">
                  {l.schedule?.trip_reference ?? "—"} · {carSeatLabel(l.leg.position)} car
                </p>
              </td>
              <td className={num}>{l.hours ?? "—"}</td>
              <td className={num}>{l.miles ?? "—"}</td>
              <td className={num}>{l.miles == null ? "—" : milesToKm(l.miles)}</td>
              <td className={num}>{l.driverPay != null ? pounds(l.driverPay) : "—"}</td>
              <td className={num}>{l.passengerPay != null ? pounds(l.passengerPay) : "—"}</td>
            </tr>
          ))}
          <tr className="border-t border-black/30 font-semibold">
            <td className="py-2 pr-3">Shift total</td>
            <td className={num}>{totalHours ?? "—"}</td>
            <td className={num}>{totalMiles ?? "—"}</td>
            <td className={num}>{totalMiles == null ? "—" : milesToKm(totalMiles)}</td>
            <td className={num}>{totalDriverPay != null ? pounds(totalDriverPay) : "—"}</td>
            <td className={num}>{totalPassengerPay != null ? pounds(totalPassengerPay) : "—"}</td>
          </tr>
        </tbody>
      </table>
      <p className="mt-2 text-xs text-neutral-600">Mileage pay and expenses are in Payment below.</p>

      {legs.map((l) =>
        l.schedule ? (
          <section key={`${l.leg.tripId}-${l.leg.carId}`} className="mt-10 break-inside-avoid-page">
            <h2 className="text-lg font-semibold">
              Leg {l.leg.leg} · {carSeatLabel(l.leg.position)} car · {l.schedule.trip_reference ?? "—"}
            </h2>
            <p className="mt-1 text-sm text-neutral-700">
              {formatJobDate(l.leg.jobDate)}
              {l.schedule.route ? ` · ${l.schedule.route}` : ""}
            </p>
            <p className="mt-1 text-sm">{crewLine(l.onLeg)}</p>
            <CarLegBody invoices={l.onLeg} variant="print" />
          </section>
        ) : null,
      )}

      <CarPaymentBlock
        seats={members.map((m) => ({
          pay: invoicesSeatPayment(m.invoices),
          person: profileById[m.id] ?? null,
          ownerRole: m.role,
        }))}
      />
    </div>
  );
}
