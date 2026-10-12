/** Finder cannot use `/` in a filename; the rest of the invoice title stays. */
export function pdfFilename(title: string): string {
  const base = title.replace(/[/\\?%*:|"<>]/g, "-").replace(/\s+/g, " ").trim() || "invoice";
  return `${base}.pdf`;
}

export function printInvoicePdf(title: string) {
  const previous = document.title;
  document.title = pdfFilename(title).replace(/\.pdf$/i, "");
  const restore = () => {
    document.title = previous;
    window.removeEventListener("afterprint", restore);
  };
  window.addEventListener("afterprint", restore);
  window.print();
}
