"use client";

import { deletePerson, saveHourlyRate, updatePersonIdentity, type PersonRow } from "@/app/actions/people";
import { useRouter } from "next/navigation";
import { useState } from "react";

export function PeopleTable({ people, currentUserId }: { people: PersonRow[]; currentUserId: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<PersonRow | null>(null);
  const [editing, setEditing] = useState<PersonRow | null>(null);
  const [recordsSaved, setRecordsSaved] = useState(false);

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
              <th className="px-4 py-3 font-medium">Hourly rate</th>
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
                <td className="px-4 py-3">
                  {p.account_role === "field" ? (
                    <HourlyRateField
                      key={`${p.id}-${p.hourly_rate ?? "none"}`}
                      person={p}
                      onError={setError}
                      onSaved={() => router.refresh()}
                    />
                  ) : (
                    "—"
                  )}
                </td>
                <td className="px-4 py-3 text-right">
                  <div className="flex justify-end gap-2">
                    {p.account_role === "field" ? (
                      <button
                        type="button"
                        className="rounded-lg border border-[#243041] px-3 py-1.5"
                        onClick={() => {
                          setError(null);
                          setEditing(p);
                        }}
                      >
                        Edit
                      </button>
                    ) : null}
                    {p.id === currentUserId ? (
                      <span className="self-center text-[#8b9aab]">You</span>
                    ) : (
                      <button
                        type="button"
                        className="rounded-lg border border-[#243041] px-3 py-1.5 text-[#f0a090]"
                        onClick={() => {
                          setError(null);
                          setRecordsSaved(false);
                          setConfirming(p);
                        }}
                      >
                        Delete
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {people.length === 0 ? (
          <p className="px-4 py-6 text-sm text-[#8b9aab]">No accounts yet. Create the first field user above.</p>
        ) : null}
      </div>
      {editing ? (
        <EditIdentityModal
          person={editing}
          busy={pendingId === editing.id}
          error={error}
          onClose={() => setEditing(null)}
          onSave={async (fullName, email) => {
            setError(null);
            setPendingId(editing.id);
            const result = await updatePersonIdentity(editing.id, { fullName, email });
            setPendingId(null);
            if (!result.ok) {
              setError(result.error);
              return;
            }
            setEditing(null);
            router.refresh();
          }}
        />
      ) : null}
      {confirming ? (
        <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/70 p-4">
          <div className="max-w-lg rounded-xl border border-[#243041] bg-[#151c24] p-5">
            <h2 className="font-medium">Delete {confirming.full_name}?</h2>
            <p className="mt-3 text-sm text-[#8b9aab]">This cannot be undone.</p>
            {confirming.account_role === "field" ? (
              <div className="mt-4 rounded-lg border border-[#c44b3c] bg-[#3a1c18] p-3 text-sm">
                <p className="font-medium text-[#f0a090]">Download their reports first</p>
                <p className="mt-1 text-[#e8eef4]">
                  Every report {confirming.full_name} filed is deleted with the account — including ones already
                  printed and paid. Save a copy for your records before you continue.
                </p>
                <a
                  href={`/people/${confirming.id}/records`}
                  target="_blank"
                  rel="noreferrer"
                  className="mt-3 inline-block rounded-lg bg-[#c44b3c] px-3 py-2 font-medium text-white"
                >
                  Open all reports to save as PDF
                </a>
                <label className="mt-3 flex items-start gap-2 text-[#e8eef4]">
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={recordsSaved}
                    onChange={(e) => setRecordsSaved(e.target.checked)}
                  />
                  I have saved their reports (or I don’t need them)
                </label>
              </div>
            ) : null}
            <p className="mt-3 text-sm">Removed with this account:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[#8b9aab]">
              <li>Login, profile, phone, personal car, and bank details</li>
              <li>Every report in their name, including journey times, mileage, expenses, and printed ones</li>
              <li>Their seats on trips — they leave those jobs</li>
            </ul>
            <p className="mt-3 text-sm">Left in place:</p>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-[#8b9aab]">
              <li>The trips themselves, and everyone else still on them</li>
              <li>Reports this person filed for others as an admin — they move to you</li>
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
                disabled={pendingId === confirming.id || (confirming.account_role === "field" && !recordsSaved)}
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

function EditIdentityModal({
  person,
  busy,
  error,
  onClose,
  onSave,
}: {
  person: PersonRow;
  busy: boolean;
  error: string | null;
  onClose: () => void;
  onSave: (fullName: string, email: string) => Promise<void>;
}) {
  const [fullName, setFullName] = useState(person.full_name);
  const [email, setEmail] = useState(person.email);

  return (
    <div className="fixed inset-0 z-20 flex items-center justify-center bg-black/70 p-4">
      <form
        className="w-full max-w-lg rounded-xl border border-[#243041] bg-[#151c24] p-5"
        onSubmit={(e) => {
          e.preventDefault();
          void onSave(fullName, email);
        }}
      >
        <h2 className="font-medium">Edit {person.full_name}</h2>
        <p className="mt-2 text-sm text-[#8b9aab]">
          This is how they sign in on the phone. After you save, they use the new email.
        </p>
        {error ? <p className="mt-3 text-sm text-[#c44b3c]">{error}</p> : null}
        <label className="mt-4 block text-sm text-[#8b9aab]">
          Name
          <input
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-[#e8eef4]"
            required
          />
        </label>
        <label className="mt-3 block text-sm text-[#8b9aab]">
          Email
          <input
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2 text-[#e8eef4]"
            required
          />
        </label>
        <div className="mt-5 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            className="rounded-lg border border-[#243041] px-3 py-2 text-sm"
            onClick={onClose}
            disabled={busy}
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-lg bg-[#2a6f97] px-3 py-2 text-sm font-medium text-white disabled:opacity-60"
            disabled={busy}
          >
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}

function HourlyRateField({
  person,
  onError,
  onSaved,
}: {
  person: PersonRow;
  onError: (message: string | null) => void;
  onSaved: () => void;
}) {
  const [value, setValue] = useState(person.hourly_rate != null ? String(person.hourly_rate) : "");
  const [busy, setBusy] = useState(false);

  return (
    <form
      className="flex items-center gap-2"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        onError(null);
        const result = await saveHourlyRate(person.id, value);
        setBusy(false);
        if (!result.ok) onError(result.error);
        else onSaved();
      }}
    >
      <span className="text-[#8b9aab]">£</span>
      <input
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder="0.00"
        className="w-20 rounded-lg border border-[#243041] bg-[#0c1117] px-2 py-1"
      />
      <button type="submit" className="text-xs text-[#8b9aab] underline" disabled={busy}>
        {busy ? "…" : "Save"}
      </button>
    </form>
  );
}
