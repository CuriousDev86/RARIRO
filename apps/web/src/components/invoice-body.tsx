import { hoursFromEvents } from "@rariro/domain";

export type InvoiceEventView = {
  label: string;
  location: string | null;
  occurred_at: string | null;
  odometer: number | null;
};

export type InvoiceExpenseView = {
  details: string;
  location: string | null;
  occurred_at: string | null;
  amount: number;
};

function clock(iso: string | null): string {
  if (!iso) return "—";
  const t = iso.replace(" ", "T");
  const datePart = /^\d{4}-\d{2}-\d{2}/.test(t) ? t.slice(0, 10) : "";
  const time = t.includes("T") ? t.slice(11, 16) : "";
  if (datePart && time) {
    const [year, month, day] = datePart.split("-");
    return `${day}/${month}/${year} ${time}`;
  }
  return time || iso;
}

function pounds(amount: number): string {
  return new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(amount);
}

export function InvoiceBody({
  events,
  expenses,
  noExpenses,
  variant = "admin",
}: {
  events: InvoiceEventView[];
  expenses: InvoiceExpenseView[];
  noExpenses: boolean;
  variant?: "admin" | "print";
}) {
  const hours = hoursFromEvents(events.map((e) => ({ occurredAt: e.occurred_at })));
  const expenseTotal = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const print = variant === "print";
  const box = print ? "border border-black/20 px-3 py-2" : "rounded-lg border border-[#243041] px-3 py-2";
  const muted = print ? "text-neutral-600" : "text-[#8b9aab]";

  return (
    <div className={`mt-4 space-y-4 text-sm ${print ? "text-black" : ""}`}>
      <ul className="space-y-2">
        {events.map((e) => (
          <li key={`${e.label}-${e.occurred_at ?? ""}`} className={box}>
            <p className="font-medium">{e.label}</p>
            <p className={`mt-1 ${muted}`}>
              {clock(e.occurred_at)}
              {e.location ? ` · ${e.location}` : ""}
              {e.odometer != null ? ` · ${e.odometer} mi` : ""}
            </p>
          </li>
        ))}
      </ul>
      {hours != null ? <p className={muted}>Hours {hours}</p> : null}
      {noExpenses ? (
        <p className={muted}>No expenses</p>
      ) : expenses.length === 0 ? (
        <p className={muted}>No expense lines</p>
      ) : (
        <div>
          <p className="font-medium">Expenses · {pounds(expenseTotal)}</p>
          <ul className={`mt-2 space-y-1 ${muted}`}>
            {expenses.map((e) => (
              <li key={`${e.details}-${e.amount}`}>
                {pounds(Number(e.amount) || 0)} · {e.details}
                {e.location ? ` · ${e.location}` : ""}
                {e.occurred_at ? ` · ${clock(e.occurred_at)}` : ""}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
