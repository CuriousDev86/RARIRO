import { hoursFromEvents, kmFromEvents, milesFromEvents, pickVisibleTransitEvents, timePay } from "@rariro/domain";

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

export function invoiceJourneyTotals(
  events: InvoiceEventView[],
  includeHomeBase = true,
  firstMovement = true,
) {
  const visible = pickVisibleTransitEvents(
    events,
    includeHomeBase,
    { firstMovement },
    (e) => Boolean(e.occurred_at) || e.odometer != null,
  );
  return {
    miles: milesFromEvents(visible.map((e) => ({ odometer: e.odometer }))),
    km: kmFromEvents(visible.map((e) => ({ odometer: e.odometer }))),
  };
}

export function InvoiceBody({
  events,
  expenses,
  noExpenses,
  hourlyRate,
  variant = "admin",
  includeHomeBase = true,
  firstMovement = true,
}: {
  events: InvoiceEventView[];
  expenses: InvoiceExpenseView[];
  noExpenses: boolean;
  hourlyRate?: number | null;
  variant?: "admin" | "print";
  includeHomeBase?: boolean;
  firstMovement?: boolean;
}) {
  const visible = pickVisibleTransitEvents(
    events,
    includeHomeBase,
    { firstMovement },
    (e) => Boolean(e.occurred_at) || e.odometer != null,
  );
  const hours = hoursFromEvents(visible.map((e) => ({ occurredAt: e.occurred_at })));
  const miles = milesFromEvents(visible.map((e) => ({ odometer: e.odometer })));
  const km = kmFromEvents(visible.map((e) => ({ odometer: e.odometer })));
  const rate = hourlyRate == null || hourlyRate === undefined ? null : Number(hourlyRate);
  const pay = timePay(hours, Number.isFinite(rate as number) ? rate : null);
  const expenseTotal = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  const print = variant === "print";
  const box = print ? "border border-black/20 px-3 py-2" : "rounded-lg border border-[#243041] px-3 py-2";
  const muted = print ? "text-neutral-600" : "text-[#8b9aab]";
  const distanceLine = print
    ? miles != null
      ? `Miles ${miles} · Km ${km}`
      : null
    : miles != null
      ? `Miles ${miles}`
      : null;

  return (
    <div className={`mt-4 space-y-4 text-sm ${print ? "text-black" : ""}`}>
      <ul className="space-y-2">
        {visible.map((e) => (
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
      {hours != null || distanceLine != null || hourlyRate != null ? (
        <p className={muted}>
          {[
            hours != null ? `Hours ${hours}` : null,
            distanceLine,
            rate != null && Number.isFinite(rate) ? `Rate ${pounds(rate)}/hr` : hours != null ? "No hourly rate on file" : null,
            pay != null ? `Time pay ${pounds(pay)}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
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
