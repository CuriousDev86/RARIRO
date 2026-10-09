import { listAcceptedForExport, listExportedInvoices } from "@/app/actions/invoices";
import { ExportOps } from "./export-ops";

export default async function ExportsPage() {
  const [ready, exported] = await Promise.all([listAcceptedForExport(), listExportedInvoices()]);

  return (
    <section>
      <h1 className="text-2xl font-semibold">Exports</h1>
      <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">
        Export an accepted staff invoice as a PDF (print or save from the browser). That marks it exported. The field
        user then sees Exported on trip history and gets a notice. Forced export for admin-created invoices comes later.
      </p>
      {ready.error ? <p className="mt-4 text-sm text-[#c44b3c]">{ready.error}</p> : null}
      {exported.error ? <p className="mt-4 text-sm text-[#c44b3c]">{exported.error}</p> : null}
      <ExportOps ready={ready.invoices} exported={exported.invoices} />
    </section>
  );
}
