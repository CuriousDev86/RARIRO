import type { InvoiceListItem } from "@/app/actions/invoices";
import { ExpenseList, InvoiceBody } from "./invoice-body";

function roleLabel(role: string): string {
  return role === "driver" ? "Driver" : "Passenger";
}

export function crewLine(invoices: InvoiceListItem[]): string {
  return invoices.map((i) => `${roleLabel(i.owner_role)}: ${i.owner_name}`).join(" · ");
}

/** One car on one leg: the driver’s schedule once, then each person’s own expenses. */
export function CarLegBody({
  invoices,
  variant = "admin",
}: {
  invoices: InvoiceListItem[];
  variant?: "admin" | "print";
}) {
  const schedule = invoices.find((i) => i.owner_role === "driver") ?? invoices[0];
  if (!schedule) return null;
  return (
    <div>
      <InvoiceBody
        events={schedule.events}
        expenses={[]}
        noExpenses={schedule.no_expenses}
        hourlyRate={schedule.hourly_rate}
        includeHomeBase={schedule.include_home_base !== false}
        firstMovement={schedule.first_movement !== false}
        paidUntilOccurredAt={schedule.paid_until_occurred_at}
        variant={variant}
        showExpenses={false}
        showPay={false}
      />
      <div className="mt-4 space-y-3 text-sm">
        {invoices.map((inv) => (
          <ExpenseList
            key={inv.id}
            expenses={inv.expenses}
            noExpenses={inv.no_expenses}
            variant={variant}
            heading={`Expenses — ${inv.owner_name} (${roleLabel(inv.owner_role).toLowerCase()})`}
          />
        ))}
      </div>
    </div>
  );
}
