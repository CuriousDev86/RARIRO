import { listWorkingInvoices } from "@/app/actions/invoices";
import { InvoiceOps } from "./invoice-ops";

export default async function InvoicesPage() {
  const { invoices, error } = await listWorkingInvoices();

  return (
    <section>
      <h1 className="text-2xl font-semibold">Invoices</h1>
      <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">
        Review staff transit reports after a field user accepts a trip and submits. Accept to mark it ready for later
        export, or return with a reason so they can edit and resubmit. Admin-created invoices for force-export come
        next.
      </p>
      {error ? <p className="mt-4 text-sm text-[#c44b3c]">{error}</p> : null}
      <InvoiceOps invoices={invoices} />
    </section>
  );
}
