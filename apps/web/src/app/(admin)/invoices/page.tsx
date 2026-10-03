export default function InvoicesPage() {
  return (
    <section>
      <h1 className="text-2xl font-semibold">Invoices</h1>
      <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">
        Review staff submissions (accept or return with a reason). Create an admin invoice in a driver or
        passenger&apos;s name when something custom or incomplete must be force-exported. Staff invoices are never
        force-exported.
      </p>
      <div className="mt-8 grid gap-4 md:grid-cols-2">
        <article className="rounded-xl border border-[#243041] bg-[#151c24] p-5">
          <h2 className="font-medium">In review</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">Complete invoices submitted by drivers and passengers.</p>
        </article>
        <article className="rounded-xl border border-[#243041] bg-[#151c24] p-5">
          <h2 className="font-medium">Admin drafts</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">Custom invoices you create. Force-export only from here.</p>
        </article>
      </div>
    </section>
  );
}
