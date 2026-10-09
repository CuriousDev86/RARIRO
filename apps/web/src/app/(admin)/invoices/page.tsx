import { listWorkingInvoices } from "@/app/actions/invoices";
import { InvoiceOps } from "./invoice-ops";

export default async function InvoicesPage() {
  const { invoices, error } = await listWorkingInvoices();

  return (
    <section>
      <h1 className="text-2xl font-semibold">Invoices</h1>
      <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">
        Ordered by job date, soonest first. Each row shows the title — press View report for the journey, hours, and
        expenses. In review also has Accept and Return once opened. Return notifies the field user.
      </p>
      {error ? <p className="mt-4 text-sm text-[#c44b3c]">{error}</p> : null}
      <InvoiceOps invoices={invoices} />
    </section>
  );
}
