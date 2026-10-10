export function PageIntro({
  title,
  lead,
  steps,
}: {
  title: string;
  lead: string;
  steps?: string[];
}) {
  return (
    <header>
      <h1 className="text-2xl font-semibold">{title}</h1>
      <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">{lead}</p>
      {steps && steps.length > 0 ? (
        <ol className="mt-3 max-w-2xl list-decimal space-y-1 pl-5 text-sm text-[#8b9aab]">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      ) : null}
    </header>
  );
}
