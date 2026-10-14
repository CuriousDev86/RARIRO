"use client";

import { combineEventDateTime, splitOccurredAt } from "@rariro/domain";
import { createAdminInvoice, saveAdminInvoice, type InvoiceListItem } from "@/app/actions/invoices";
import { DeleteAdminInvoiceButton } from "./delete-admin-invoice-button";
import { InvoiceBody } from "@/components/invoice-body";
import { StatusPill } from "@/components/status-pill";
import { useRouter } from "next/navigation";
import { useState } from "react";

type FieldPerson = { id: string; full_name: string };

export function AdminInvoiceOps({
  people,
  invoices,
}: {
  people: FieldPerson[];
  invoices: InvoiceListItem[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [openIds, setOpenIds] = useState<string[]>([]);
  const [showCreate, setShowCreate] = useState(false);

  async function onCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setPending(true);
    setError(null);
    const fd = new FormData(form);
    const result = await createAdminInvoice({
      ownerId: String(fd.get("ownerId") ?? ""),
      ownerRole: String(fd.get("ownerRole") ?? "driver"),
      jobDate: String(fd.get("jobDate") ?? ""),
      leg: String(fd.get("leg") ?? "1"),
      reference: String(fd.get("reference") ?? ""),
      route: String(fd.get("route") ?? ""),
      counterpartName: String(fd.get("counterpartName") ?? ""),
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    form.reset();
    setShowCreate(false);
    router.refresh();
  }

  return (
    <section className="mt-10 space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">Admin reports</h2>
          <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">
            File a report in a field user’s name when they cannot. You fill it here, then print it on PDFs. They do not
            send it for review. Delete if you created it by mistake. Once printed, it shows on their Past jobs.
          </p>
        </div>
        <button
          type="button"
          className="shrink-0 rounded-lg border border-[#243041] px-3 py-2 text-sm"
          onClick={() => setShowCreate((value) => !value)}
        >
          {showCreate ? "Hide create form" : "Show create form"}
        </button>
      </div>
      {showCreate ? (
      <form onSubmit={onCreate} className="grid gap-3 rounded-xl border border-[#243041] bg-[#151c24] p-5 md:grid-cols-2">
        <label className="text-sm">
          Field user
          <select name="ownerId" required className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2">
            <option value="">Select</option>
            {people.map((p) => (
              <option key={p.id} value={p.id}>
                {p.full_name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          Seat
          <select name="ownerRole" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2">
            <option value="driver">Driver</option>
            <option value="passenger">Passenger</option>
          </select>
        </label>
        <label className="text-sm">
          Job date
          <input name="jobDate" placeholder="DD:MM:YY" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        <label className="text-sm">
          Leg
          <input name="leg" defaultValue="1" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        <label className="text-sm">
          Trip reference
          <input name="reference" required className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        <label className="text-sm">
          Route
          <input name="route" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        <label className="text-sm md:col-span-2">
          Partner name on the report
          <input name="counterpartName" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        {error ? <p className="md:col-span-2 text-sm text-[#c44b3c]">{error}</p> : null}
        <button
          type="submit"
          disabled={pending || people.length === 0}
          className="md:col-span-2 rounded-lg bg-[#c44b3c] py-2.5 font-medium text-white disabled:opacity-60"
        >
          {pending ? "Creating…" : "Create admin report"}
        </button>
      </form>
      ) : null}
      {invoices.length === 0 ? (
        <p className="text-sm text-[#8b9aab]">No admin-filed reports waiting to print.</p>
      ) : (
        <ul className="space-y-3">
          {invoices.map((inv) => (
            <AdminInvoiceEditor
              key={inv.id}
              inv={inv}
              open={openIds.includes(inv.id)}
              onToggle={() => setOpenIds((ids) => (ids.includes(inv.id) ? ids.filter((id) => id !== inv.id) : [...ids, inv.id]))}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function AdminInvoiceEditor({
  inv,
  open,
  onToggle,
}: {
  inv: InvoiceListItem;
  open: boolean;
  onToggle: () => void;
}) {
  const router = useRouter();
  const [title, setTitle] = useState(inv.title ?? "");
  const [noExpenses, setNoExpenses] = useState(inv.no_expenses);
  const [events, setEvents] = useState(inv.events.map((e) => {
    const stamp = splitOccurredAt(e.occurred_at, inv.job_date);
    return {
      id: e.id ?? "",
      label: e.label,
      location: e.location ?? "",
      occurred_date: stamp.date,
      occurred_time: stamp.time,
      odometer: e.odometer != null ? String(e.odometer) : "",
    };
  }));
  const [expenses, setExpenses] = useState(
    inv.expenses.length
      ? inv.expenses.map((e) => ({ details: e.details, location: e.location ?? "", amount: String(e.amount) }))
      : [{ details: "", location: "", amount: "" }],
  );
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSave() {
    setBusy(true);
    setMessage(null);
    const stamps: { id: string; location: string; occurred_at: string; odometer: string }[] = [];
    for (const row of events.filter((e) => e.id)) {
      const stamp = combineEventDateTime(row.occurred_date, row.occurred_time, inv.job_date);
      if (!stamp.ok) {
        setBusy(false);
        setMessage(stamp.reason);
        return;
      }
      stamps.push({
        id: row.id,
        location: row.location,
        occurred_at: stamp.iso ?? "",
        odometer: row.odometer,
      });
    }
    const result = await saveAdminInvoice({
      invoiceId: inv.id,
      title,
      noExpenses,
      events: stamps,
      expenses,
    });
    setBusy(false);
    if (!result.ok) {
      setMessage(result.error);
      return;
    }
    setMessage("Saved.");
    router.refresh();
  }

  return (
    <li className="rounded-xl border border-[#243041] bg-[#151c24]">
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <StatusPill status="admin_invoice" />
            <span className="text-xs uppercase tracking-wide text-[#8b9aab]">{inv.owner_role}</span>
          </div>
          <p className="mt-1 font-medium">{inv.title?.trim() || inv.trip_reference || "Untitled report"}</p>
          <p className="mt-1 text-sm text-[#8b9aab]">{inv.owner_name}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className="rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={onToggle}>
            {open ? "Hide editor" : "Fill report"}
          </button>
          <DeleteAdminInvoiceButton invoiceId={inv.id} />
        </div>
      </div>
      {open ? (
        <div className="space-y-3 border-t border-[#243041] px-5 py-4">
          <label className="block text-sm">
            Invoice title
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2"
            />
          </label>
          {events.map((row) => (
            <div key={row.id || row.label} className="rounded-lg border border-[#243041] px-3 py-3">
              <p className="font-medium">{row.label}</p>
              <div className="mt-2 grid gap-2 md:grid-cols-4">
                <input
                  placeholder="Location"
                  value={row.location}
                  onChange={(e) => setEvents((list) => list.map((x) => (x.id === row.id ? { ...x, location: e.target.value } : x)))}
                  className="rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-sm"
                />
                <input
                  placeholder="DD:MM:YY"
                  value={row.occurred_date}
                  onChange={(e) => setEvents((list) => list.map((x) => (x.id === row.id ? { ...x, occurred_date: e.target.value } : x)))}
                  className="rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-sm"
                />
                <input
                  placeholder="HH:MM"
                  value={row.occurred_time}
                  onChange={(e) => setEvents((list) => list.map((x) => (x.id === row.id ? { ...x, occurred_time: e.target.value } : x)))}
                  className="rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-sm"
                />
                <input
                  placeholder="Odometer"
                  value={row.odometer}
                  onChange={(e) => setEvents((list) => list.map((x) => (x.id === row.id ? { ...x, odometer: e.target.value } : x)))}
                  className="rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-sm"
                />
              </div>
            </div>
          ))}
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={noExpenses} onChange={(e) => setNoExpenses(e.target.checked)} />
            No expenses
          </label>
          {!noExpenses
            ? expenses.map((row, index) => (
                <div key={index} className="grid gap-2 md:grid-cols-3">
                  <input
                    placeholder="What it was"
                    value={row.details}
                    onChange={(e) =>
                      setExpenses((list) => list.map((x, i) => (i === index ? { ...x, details: e.target.value } : x)))
                    }
                    className="rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-sm"
                  />
                  <input
                    placeholder="Location"
                    value={row.location}
                    onChange={(e) =>
                      setExpenses((list) => list.map((x, i) => (i === index ? { ...x, location: e.target.value } : x)))
                    }
                    className="rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-sm"
                  />
                  <input
                    placeholder="Amount"
                    value={row.amount}
                    onChange={(e) =>
                      setExpenses((list) => list.map((x, i) => (i === index ? { ...x, amount: e.target.value } : x)))
                    }
                    className="rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-sm"
                  />
                </div>
              ))
            : null}
          {!noExpenses ? (
            <button
              type="button"
              className="text-sm text-[#8b9aab] underline"
              onClick={() => setExpenses((list) => [...list, { details: "", location: "", amount: "" }])}
            >
              Add expense
            </button>
          ) : null}
          <InvoiceBody events={inv.events} expenses={inv.expenses} noExpenses={inv.no_expenses} hourlyRate={inv.hourly_rate} includeHomeBase={inv.include_home_base !== false} firstMovement={inv.first_movement !== false} paidUntilOccurredAt={inv.paid_until_occurred_at} />
          {message ? <p className="text-sm text-[#8b9aab]">{message}</p> : null}
          <button
            type="button"
            className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
            disabled={busy}
            onClick={() => void onSave()}
          >
            {busy ? "Saving…" : "Save report"}
          </button>
        </div>
      ) : null}
    </li>
  );
}
