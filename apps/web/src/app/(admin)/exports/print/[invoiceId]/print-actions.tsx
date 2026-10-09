"use client";

export function PrintActions() {
  return (
    <div className="print:hidden mb-6 flex gap-3">
      <button type="button" className="rounded-lg bg-[#c44b3c] px-4 py-2 text-sm font-medium text-white" onClick={() => window.print()}>
        Print / save PDF
      </button>
      <a href="/exports" className="rounded-lg border border-[#243041] px-4 py-2 text-sm">
        Back to exports
      </a>
    </div>
  );
}
