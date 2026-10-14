import { listAcceptedForExport, listAdminInvoices, listExportedInvoices } from "@/app/actions/invoices";
import { PageIntro } from "@/components/page-intro";
import { ExportOps } from "./export-ops";

export default async function ExportsPage() {
  const [ready, forceReady, exported] = await Promise.all([
    listAcceptedForExport(),
    listAdminInvoices(),
    listExportedInvoices(),
  ]);

  return (
    <section>
      <PageIntro
        title="PDFs"
        lead="Print or save a report. Opening it does not finish the job — only Print / save PDF marks it exported. The field user then sees Exported on Past jobs."
        steps={[
          "Accepted reports — grouped by shift. Shift invoice is one car across its legs. Open a shift for a joint Print PDF per car and leg.",
          "Admin reports — ones you filed on Invoices; print here, no phone review.",
          "Already printed — grouped by shift. Open a shift card to print again.",
        ]}
      />
      {ready.error ? <p className="mt-4 text-sm text-[#c44b3c]">{ready.error}</p> : null}
      {forceReady.error ? <p className="mt-4 text-sm text-[#c44b3c]">{forceReady.error}</p> : null}
      {exported.error ? <p className="mt-4 text-sm text-[#c44b3c]">{exported.error}</p> : null}
      <ExportOps ready={ready.invoices} forceReady={forceReady.invoices} exported={exported.invoices} />
    </section>
  );
}
