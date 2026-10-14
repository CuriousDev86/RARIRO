import { KM_PAY_RATE_GBP, type SeatPayment } from "@rariro/domain";
import type { PaymentProfile } from "@/app/actions/invoices";

function pounds(amount: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(amount);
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
  const role = ownerRole === "passenger" ? "Passenger" : ownerRole === "driver" ? "Driver" : null;
  return (
    <section className="mt-10 border-t border-black/20 pt-4 text-sm text-black">
      <h2 className="text-lg font-semibold">Payment</h2>
      <ul className="mt-3 space-y-1">
        <li>
          Hours {pay.hours ?? "—"}
          {pay.hourlyRate != null ? ` × ${pounds(pay.hourlyRate)}/hr` : " · no hourly rate on file"}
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
        <li className="font-medium">This person is owed {pay.owed != null ? pounds(pay.owed) : "—"}</li>
      </ul>
      <div className="mt-4">
        <p className="font-medium">
          {person?.full_name ?? "—"}
          {role ? ` (${role})` : ""}
        </p>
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
    </section>
  );
}
