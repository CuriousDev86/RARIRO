"use client";

import { deletePerson, type PersonRow } from "@/app/actions/people";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function PeopleTable({ people, currentUserId }: { people: PersonRow[]; currentUserId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<PersonRow | null>(null);

  async function onConfirm() {
    if (!confirming) return;
    setError(null);
    setPendingId(confirming.id);
    const result = await deletePerson(confirming.id);
    setPendingId(null);
    setConfirming(null);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    router.refresh();
  }

  return (
    <>
      {error ? <p className="mt-4 text-sm text-[#c44b3c]">{error}</p> : null}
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
              <th className="px-4 py-3 font-medium"> </th>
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
                <td className="px-4 py-3 text-right">
                  {p.id === currentUserId ? (
                    <span className="text-[#8b9aab]">You</span>
                  ) : (
                    <button
                      type="button"
                      className="rounded-lg border border-[#243041] px-3 py-1.5 text-[#f0a090]"
                      onClick={() => {
                        setError(null);
                        setConfirming(p);
                      }}
                    >
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {people.length === 0 ? (
          <p className="px-4 py-6 text-sm text-[#8b9aab]">No people yet. Create the first field user above.</p>
        ) : null}
      </div>
      {confirming ? (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/70 p-4">
          <div className="max-w-lg rounded-xl border border-[#243041] bg-[#151c24] p-5">
            <h2 className="font-medium">Delete {confirming.full_name}?</h2>
            <p className="mt-3 text-sm text-[#8b9aab]">This cannot be undone.</p>
            <p className="mt-3 text-sm">Removed with this account:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[#8b9aab]">
              <li>Login, profile, phone, personal car, and bank details</li>
              <li>Every invoice they filed or created, including journey times, mileage, and expenses</li>
              <li>Their seats on trips — they leave those jobs</li>
            </ul>
            <p className="mt-3 text-sm">Left in place:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[#8b9aab]">
              <li>The trips themselves, and everyone else still on them</li>
              <li>
                Other people’s invoices that named them as driver or passenger. Those reports stay, and the name can
                remain on the report. The link to this login is removed.
              </li>
            </ul>
            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                className="rounded-lg border border-[#243041] px-3 py-2 text-sm"
                onClick={() => setConfirming(null)}
                disabled={pendingId === confirming.id}
              >
                Cancel
              </button>
              <button
                type="button"
                className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
                disabled={pendingId === confirming.id}
                onClick={() => void onConfirm()}
              >
                {pendingId === confirming.id ? "Deleting…" : "Delete this person"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  );
}
