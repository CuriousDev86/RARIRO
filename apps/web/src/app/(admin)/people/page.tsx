import { listPeople } from "@/app/actions/people";
import { CreatePersonForm } from "./create-person-form";

export default async function PeoplePage() {
  const { people, error } = await listPeople();

  return (
    <section>
      <h1 className="text-2xl font-semibold">People</h1>
      <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">
        Create admin or field accounts only. Driver or passenger is set when you assign them to a trip car. You set
        their first password. Contact, personal car, and bank are visible here; other field users cannot see them.
      </p>
      {error ? <p className="mt-4 text-sm text-[#c44b3c]">{error}</p> : null}
      <CreatePersonForm />
      <div className="mt-8 overflow-x-auto rounded-xl border border-[#243041]">
        <table className="w-full text-left text-sm">
          <thead className="bg-[#151c24] text-[#8b9aab]">
            <tr>
              <th className="px-4 py-3 font-medium">Name</th>
              <th className="px-4 py-3 font-medium">Account</th>
              <th className="px-4 py-3 font-medium">Email</th>
              <th className="px-4 py-3 font-medium">Phone</th>
              <th className="px-4 py-3 font-medium">Personal car</th>
              <th className="px-4 py-3 font-medium">Bank</th>
            </tr>
          </thead>
          <tbody>
            {people.map((p) => (
              <tr key={p.id} className="border-t border-[#243041]">
                <td className="px-4 py-3">{p.full_name}</td>
                <td className="px-4 py-3 capitalize">{p.account_role}</td>
                <td className="px-4 py-3">{p.email}</td>
                <td className="px-4 py-3">{p.phone ?? "—"}</td>
                <td className="px-4 py-3">
                  {p.personal_vehicle_label
                    ? `${p.personal_vehicle_label}${p.personal_vehicle_registration ? ` (${p.personal_vehicle_registration})` : ""}`
                    : "—"}
                </td>
                <td className="px-4 py-3">
                  {p.bank_sort_code && p.bank_account_number
                    ? `${p.bank_account_name ?? ""} ${p.bank_sort_code} / ${p.bank_account_number}`
                    : "—"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {people.length === 0 && !error ? (
          <p className="px-4 py-6 text-sm text-[#8b9aab]">No people yet. Create the first field user above.</p>
        ) : null}
      </div>
    </section>
  );
}
