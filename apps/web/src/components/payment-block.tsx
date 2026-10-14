import { KM_PAY_RATE_GBP, sumNullable, type SeatPayment } from "@rariro/domain";
import type { PaymentProfile } from "@/app/actions/invoices";

function pounds(amount: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(amount);
}

function roleLabel(ownerRole?: string | null): string | null {
  return ownerRole === "passenger" ? "Passenger" : ownerRole === "driver" ? "Driver" : null;
}

function SeatPaymentLines({
  pay,
  person,
  ownerRole,
  showName,
}: {
  pay: SeatPayment;
  person?: PaymentProfile | null;
  ownerRole?: string | null;
  showName: boolean;
}) {
  const role = roleLabel(ownerRole);
  return (
    <>
      {showName ? (
        <p className="mt-4 font-medium">
          {person?.full_name ?? "—"}
          {role ? ` (${role})` : ""}
        </p>
      ) : null}
      <ul className="mt-3 space-y-1">
        <li>
          Hours {pay.hours ?? "—"}
          {pay.hourlyRate != null
            ? ` × ${pounds(pay.hourlyRate)}/hr`
            : pay.timePay != null
              ? " · each leg at its own hourly rate"
              : " · no hourly rate on file"}
          {pay.timePay != null ? ` = ${pounds(pay.timePay)}` : ""}
        </li>
        {pay.mileagePay != null ? (
          <li>
            Miles {pay.miles} · Km {pay.km} × {pounds(KM_PAY_RATE_GBP)}/km = {pounds(pay.mileagePay)}
          </li>
        ) : ownerRole === "driver" ? (
          <li>Miles {pay.miles ?? "—"} · Km {pay.km ?? "—"} · no mileage pay</li>
        ) : (
          <li>Mileage is paid to the driver of this car</li>
        )}
        <li>Expenses {pounds(pay.expenses)}</li>
        <li className="font-medium">
          {showName ? `${person?.full_name ?? "This person"} is owed` : "This person is owed"}{" "}
          {pay.owed != null ? pounds(pay.owed) : "—"}
        </li>
      </ul>
      <div className="mt-3">
        {!showName ? (
          <p className="font-medium">
            {person?.full_name ?? "—"}
            {role ? ` (${role})` : ""}
          </p>
        ) : null}
        {person?.bank_sort_code || person?.bank_account_number ? (
          <>
            <p className="mt-1">Sort code {person.bank_sort_code ?? "—"}</p>
            <p>Account number {person.bank_account_number ?? "—"}</p>
            {person.bank_account_name ? <p>Account name {person.bank_account_name}</p> : null}
          </>
        ) : (
          <p className="mt-1 text-neutral-600">No bank details on file</p>
        )}
      </div>
    </>
  );
}

export function PaymentBlock({
  pay,
  person,
  ownerRole,
}: {
  pay: SeatPayment;
  person?: PaymentProfile | null;
  ownerRole?: string | null;
}) {
  return (
    <section className="mt-10 border-t border-black/20 pt-4 text-sm text-black">
      <h2 className="text-lg font-semibold">Payment</h2>
      <SeatPaymentLines pay={pay} person={person} ownerRole={ownerRole} showName={false} />
    </section>
  );
}

export type CarSeatPayment = { pay: SeatPayment; person: PaymentProfile | null; ownerRole: string };

/** One car: each person’s lines and bank, then what the car is owed in total. */
export function CarPaymentBlock({ seats }: { seats: CarSeatPayment[] }) {
  const total = sumNullable(seats.map((s) => s.pay.owed));
  return (
    <section className="mt-10 border-t border-black/20 pt-4 text-sm text-black">
      <h2 className="text-lg font-semibold">Payment</h2>
      {seats.map((s) => (
        <SeatPaymentLines key={`${s.ownerRole}-${s.person?.id ?? ""}`} pay={s.pay} person={s.person} ownerRole={s.ownerRole} showName />
      ))}
      <p className="mt-4 border-t border-black/20 pt-3 font-semibold">
        Total for this car {total != null ? pounds(total) : "—"}
      </p>
    </section>
  );
}
