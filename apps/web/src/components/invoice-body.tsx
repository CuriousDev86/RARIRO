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

export function ExpenseList({
  expenses,
  noExpenses,
  variant = "admin",
  heading = "Expenses",
}: {
  expenses: InvoiceExpenseView[];
  noExpenses: boolean;
  variant?: "admin" | "print";
  heading?: string;
}) {
  const muted = variant === "print" ? "text-neutral-600" : "text-[#8b9aab]";
  const total = expenses.reduce((sum, e) => sum + (Number(e.amount) || 0), 0);
  if (noExpenses) return <p className={muted}>{heading} · none</p>;
  if (expenses.length === 0) return <p className={muted}>{heading} · no expense lines</p>;
  return (
    <div>
      <p className="font-medium">
        {heading} · {pounds(total)}
      </p>
      <ul className={`mt-2 space-y-1 ${muted}`}>
        {expenses.map((e, i) => (
          <li key={`${e.details}-${e.amount}-${i}`}>
            {pounds(Number(e.amount) || 0)} · {e.details}
            {e.location ? ` · ${e.location}` : ""}
            {e.occurred_at ? ` · ${clock(e.occurred_at)}` : ""}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function InvoiceBody({
  events,
  expenses,
  noExpenses,
  hourlyRate,
  variant = "admin",
  includeHomeBase = true,
  firstMovement = true,
  paidUntilOccurredAt = null,
  showExpenses = true,
  showPay = true,
}: {
  events: InvoiceEventView[];
  expenses: InvoiceExpenseView[];
  noExpenses: boolean;
  hourlyRate?: number | null;
  variant?: "admin" | "print";
  includeHomeBase?: boolean;
  firstMovement?: boolean;
  paidUntilOccurredAt?: string | null;
  /** Off when the expenses are listed per person underneath (joint car reports). */
  showExpenses?: boolean;
  /** Off when pay is set out per person in the payment section. */
  showPay?: boolean;
}) {
  const visible = pickVisibleTransitEvents(
    events,
    includeHomeBase,
    { firstMovement },
    (e) => Boolean(e.occurred_at) || e.odometer != null,
  );
  const paidUntil = includeHomeBase ? null : paidUntilOccurredAt;
  const hours = hoursFromEvents(
    visible.map((e) => ({ occurredAt: e.occurred_at })),
    paidUntil,
  );
  const miles = milesFromEvents(visible.map((e) => ({ odometer: e.odometer })));
  const km = kmFromEvents(visible.map((e) => ({ odometer: e.odometer })));
  const rate = hourlyRate == null || hourlyRate === undefined ? null : Number(hourlyRate);
  const pay = timePay(hours, Number.isFinite(rate as number) ? rate : null);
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
      {hours != null || distanceLine != null || (showPay && hourlyRate != null) ? (
        <p className={muted}>
          {[
            hours != null ? `Hours ${hours}` : null,
            distanceLine,
            !showPay
              ? null
              : rate != null && Number.isFinite(rate)
                ? `Rate ${pounds(rate)}/hr`
                : hours != null
                  ? "No hourly rate on file"
                  : null,
            showPay && pay != null ? `Time pay ${pounds(pay)}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      ) : null}
      {paidUntil ? (
        <p className={muted}>Includes time until next start at PUP {clock(paidUntil)}</p>
      ) : null}
      {showExpenses ? <ExpenseList expenses={expenses} noExpenses={noExpenses} variant={variant} /> : null}
    </div>
  );
}
