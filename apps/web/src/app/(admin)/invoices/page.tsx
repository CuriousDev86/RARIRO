import { listAdminInvoices, listWorkingInvoices } from "@/app/actions/invoices";
import { listPeople } from "@/app/actions/people";
import { PageIntro } from "@/components/page-intro";
import { AdminInvoiceOps } from "./admin-invoice-ops";
import { InvoiceOps, StaffDrafts } from "./invoice-ops";

export default async function InvoicesPage() {
  const [staff, adminInvoices, people] = await Promise.all([listWorkingInvoices(), listAdminInvoices(), listPeople()]);
  const fieldPeople = people.people.filter((p) => p.account_role === "field").map((p) => ({ id: p.id, full_name: p.full_name }));

  return (
    <section>
      <PageIntro
        title="Invoices"
        lead="Transit reports from the field. Check what they sent, then accept or send back. Accepted reports move to PDFs."
        steps={[
          "In review — open the report, then Accept or Return with a reason.",
          "Returned — they still need to fix it on the phone.",
          "Accepted — ready to print from PDFs. Drafts at the bottom are not sent yet.",
        ]}
      />
      {staff.error ? <p className="mt-4 text-sm text-[#c44b3c]">{staff.error}</p> : null}
      {adminInvoices.error ? <p className="mt-4 text-sm text-[#c44b3c]">{adminInvoices.error}</p> : null}
      <InvoiceOps invoices={staff.invoices} />
      <AdminInvoiceOps people={fieldPeople} invoices={adminInvoices.invoices} />
      <StaffDrafts invoices={staff.invoices} />
    </section>
  );
}
