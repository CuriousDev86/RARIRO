"use client";

import { assignmentOccupiesSeat, canCloseTripAsHistory, canDiscardIncompleteTrip, carJobStatus, formatJobDate } from "@rariro/domain";
import { StatusPill } from "@/components/status-pill";
import { assignSeat, closeTrip, createTrip, deleteTrip, deleteUnusedTrip, discardIncompleteTrip, retractAssignment, type TripListItem } from "@/app/actions/trips";
import type { PersonRow } from "@/app/actions/people";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

function personById(people: PersonRow[], id: string) {
  return people.find((p) => p.id === id);
}

function DriverDetails({ person }: { person: PersonRow | undefined }) {
  if (!person) return null;
  const vehicle = [person.personal_vehicle_label, person.personal_vehicle_registration].filter(Boolean).join(" · ");
  return (
    <p className="mt-2 text-sm text-[#8b9aab]">
      {person.full_name}
      {person.phone ? ` · ${person.phone}` : ""}
      {vehicle ? ` · ${vehicle}` : " · no personal car on profile yet"}
      {person.email ? ` · ${person.email}` : ""}
    </p>
  );
}

function TripCard({
  trip,
  fieldOptions,
  onAssign,
  onError,
  onRefresh,
}: {
  trip: TripListItem;
  fieldOptions: PersonRow[];
  onAssign: (e: React.FormEvent<HTMLFormElement>, tripId: string) => Promise<void>;
  onError: (message: string | null) => void;
  onRefresh: () => void;
}) {
  return (
    <article className="rounded-xl border border-[#243041] bg-[#151c24] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-[#c44b3c]">
            {formatJobDate(trip.job_date)} · Leg {trip.leg}
          </p>
          <h2 className="text-lg font-medium">{trip.reference}</h2>
          <p className="mt-1 text-sm text-[#8b9aab]">{trip.route ?? "No route"}</p>
          <div className="mt-2">
            <StatusPill status={trip.status} />
          </div>
        </div>
        {trip.status !== "closed" && canCloseTripAsHistory(trip.assignments).ok ? (
          <button
            type="button"
            className="text-sm text-[#8b9aab] underline"
            onClick={async () => {
              const result = await closeTrip(trip.id);
              if (!result.ok) onError(result.error);
              else onRefresh();
            }}
          >
            Close as history
          </button>
        ) : null}
        {trip.status !== "closed" &&
        trip.assignments.length > 0 &&
        canDiscardIncompleteTrip(trip.assignments).ok ? (
          <button
            type="button"
            className="text-sm text-[#c44b3c] underline"
            onClick={async () => {
              const result = await discardIncompleteTrip(trip.id);
              if (!result.ok) onError(result.error);
              else onRefresh();
            }}
          >
            Cancel incomplete trip
          </button>
        ) : null}
        {trip.assignments.length === 0 ? (
          <button
            type="button"
            className="text-sm text-[#c44b3c] underline"
            onClick={async () => {
              const result = await deleteUnusedTrip(trip.id);
              if (!result.ok) onError(result.error);
              else onRefresh();
            }}
          >
            Delete empty trip
          </button>
        ) : null}
        {trip.assignments.length > 0 && !trip.assignments.some((a) => a.status === "live") ? (
          <button
            type="button"
            className="text-sm text-[#c44b3c] underline"
            onClick={async () => {
              const ok = window.confirm(
                `Delete ${trip.reference}? This removes the trip, seats, and invoices filed on it. Other people’s reports that only named this job as a partner stay. This cannot be undone.`,
              );
              if (!ok) return;
              const result = await deleteTrip(trip.id);
              if (!result.ok) onError(result.error);
              else onRefresh();
            }}
          >
            Delete this trip
          </button>
        ) : null}
      </div>

      <div className="mt-4 grid gap-4 md:grid-cols-2">
        {trip.cars
          .slice()
          .sort((a, b) => (a.position === "lead" ? -1 : 1))
          .map((car) => {
            const seats = trip.assignments.filter((a) => a.car_id === car.id);
            const occupying = seats.filter((s) => assignmentOccupiesSeat(s.status));
            const driver = occupying.find((s) => s.trip_role === "driver");
            const driverPerson = driver ? personById(fieldOptions, driver.user_id) : undefined;
            return (
              <div key={car.id} className="rounded-lg border border-[#243041] p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-medium capitalize">{car.position} car</p>
                  <StatusPill status={carJobStatus(seats)} />
                </div>
                <p className="text-sm text-[#8b9aab]">{car.vehicle_label ?? "—"}</p>
                <DriverDetails person={driverPerson} />
                <ul className="mt-2 space-y-1 text-sm">
                  {seats.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="capitalize">{s.trip_role}</span>: {s.full_name} <StatusPill status={s.status} />
                      </span>
                      {trip.status !== "closed" && (s.status === "pending_accept" || s.status === "accepted") ? (
                        <button
                          type="button"
                          className="text-xs text-[#c44b3c] underline"
                          onClick={async () => {
                            const result = await retractAssignment(s.id);
                            if (!result.ok) onError(result.error);
                            else onRefresh();
                          }}
                        >
                          Unassign
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {trip.status !== "closed" && occupying.length < 2 ? (
                  <form className="mt-3 flex flex-col gap-2" onSubmit={(e) => onAssign(e, trip.id)}>
                    <input type="hidden" name="carId" value={car.id} />
                    <p className="text-sm text-[#c44b3c]">
                      {seats.some((s) => s.status === "forfeited")
                        ? `Someone forfeited. Assign a replacement ${occupying.some((s) => s.trip_role === "driver") ? "passenger" : "driver"}.`
                        : `This car still needs a ${occupying.some((s) => s.trip_role === "driver") ? "passenger" : "driver"}.`}
                    </p>
                    <select name="userId" required className="rounded border border-[#243041] bg-[#0c1117] px-2 py-1 text-sm">
                      <option value="">Select person…</option>
                      {fieldOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.full_name}
                        </option>
                      ))}
                    </select>
                    <select
                      name="tripRole"
                      defaultValue={occupying.some((s) => s.trip_role === "driver") ? "passenger" : "driver"}
                      className="rounded border border-[#243041] bg-[#0c1117] px-2 py-1 text-sm"
                    >
                      <option value="driver">Driver</option>
                      <option value="passenger">Passenger</option>
                    </select>
                    <button type="submit" className="rounded bg-[#243041] py-1 text-sm">
                      {seats.some((s) => s.status === "forfeited") ? "Assign replacement" : "Fill empty seat"}
                    </button>
                  </form>
                ) : null}
              </div>
            );
          })}
      </div>
    </article>
  );
}

export function TripOps({
  trips,
  fieldUsers,
}: {
  trips: TripListItem[];
  fieldUsers: PersonRow[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [carCount, setCarCount] = useState<1 | 2>(1);
  const [pending, setPending] = useState(false);
  const [rearDriverId, setRearDriverId] = useState("");
  const [leadDriverId, setLeadDriverId] = useState("");
  const [showClosed, setShowClosed] = useState(false);
  const openTrips = trips.filter((t) => t.status !== "closed");
  const closedTrips = trips.filter((t) => t.status === "closed");

  const fieldOptions = useMemo(
    () => fieldUsers.filter((p) => p.account_role === "field"),
    [fieldUsers],
  );

  async function onCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    setPending(true);
    setError(null);
    const fd = new FormData(form);
    const result = await createTrip({
      reference: String(fd.get("reference") ?? ""),
      leg: Number(fd.get("leg") ?? 1),
      jobDate: String(fd.get("jobDate") ?? ""),
      route: String(fd.get("route") ?? ""),
      carCount,
      rearDriverId: String(fd.get("rearDriverId") ?? ""),
      rearPassengerId: String(fd.get("rearPassengerId") ?? ""),
      leadDriverId: carCount === 2 ? String(fd.get("leadDriverId") ?? "") : undefined,
      leadPassengerId: carCount === 2 ? String(fd.get("leadPassengerId") ?? "") : undefined,
    });
    setPending(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    form.reset();
    setCarCount(1);
    setRearDriverId("");
    setLeadDriverId("");
    router.refresh();
  }

  async function onAssign(e: React.FormEvent<HTMLFormElement>, tripId: string) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const result = await assignSeat({
      tripId,
      carId: String(fd.get("carId") ?? ""),
      userId: String(fd.get("userId") ?? ""),
      tripRole: fd.get("tripRole") === "passenger" ? "passenger" : "driver",
    });
    if (!result.ok) {
      setError(result.error);
      return;
    }
    form.reset();
    router.refresh();
  }

  return (
    <div className="mt-6 space-y-8">
      <form onSubmit={onCreate} className="grid gap-3 rounded-xl border border-[#243041] bg-[#151c24] p-5 md:grid-cols-2">
        <h2 className="md:col-span-2 font-medium">New trip</h2>
        <p className="md:col-span-2 text-sm text-[#8b9aab]">
          Reference is the customer or INTL number. Use the same reference on a later leg. One car is Rear. Two cars
          are Lead + Rear. Each car needs a driver and a passenger.
        </p>
        <label className="text-sm md:col-span-2">
          Trip reference
          <input name="reference" required placeholder="A22040 // INTL-408" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        <label className="text-sm">
          Leg
          <input name="leg" type="number" min={1} defaultValue={1} className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        <label className="text-sm">
          Job date
          <input name="jobDate" type="date" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        <label className="text-sm md:col-span-2">
          Route
          <input name="route" placeholder="Folkestone to Hounslow" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        <label className="text-sm md:col-span-2">
          Cars
          <select
            className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2"
            value={carCount}
            onChange={(e) => setCarCount(Number(e.target.value) === 2 ? 2 : 1)}
          >
            <option value={1}>One car (Rear)</option>
            <option value={2}>Two cars (Lead + Rear)</option>
          </select>
        </label>

        {carCount === 2 ? (
          <div className="md:col-span-2 grid gap-3 rounded-lg border border-[#243041] p-3 md:grid-cols-2">
            <p className="md:col-span-2 font-medium">Lead car — pick who is driving this vehicle</p>
            <label className="text-sm">
              Lead driver
              <select
                name="leadDriverId"
                required={carCount === 2}
                value={leadDriverId}
                onChange={(e) => setLeadDriverId(e.target.value)}
                className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2"
              >
                <option value="">Select driver…</option>
                {fieldOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}
                  </option>
                ))}
              </select>
              <DriverDetails person={personById(fieldOptions, leadDriverId)} />
            </label>
            <label className="text-sm">
              Lead passenger
              <select name="leadPassengerId" required={carCount === 2} className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2">
                <option value="">Select passenger…</option>
                {fieldOptions.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.full_name}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ) : null}

        <div className="md:col-span-2 grid gap-3 rounded-lg border border-[#243041] p-3 md:grid-cols-2">
          <p className="md:col-span-2 font-medium">Rear car — pick who is driving this vehicle</p>
          <label className="text-sm">
            Rear driver
            <select
              name="rearDriverId"
              required
              value={rearDriverId}
              onChange={(e) => setRearDriverId(e.target.value)}
              className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2"
            >
              <option value="">Select driver…</option>
              {fieldOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </select>
            <DriverDetails person={personById(fieldOptions, rearDriverId)} />
          </label>
          <label className="text-sm">
            Rear passenger
            <select name="rearPassengerId" required className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2">
              <option value="">Select passenger…</option>
              {fieldOptions.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.full_name}
                </option>
              ))}
            </select>
          </label>
        </div>
        {fieldOptions.length === 0 ? (
          <p className="md:col-span-2 text-sm text-[#c44b3c]">
            Add field staff on People first. They add their personal car on the phone so the registration shows here.
          </p>
        ) : null}
        {error ? <p className="md:col-span-2 text-sm text-[#c44b3c]">{error}</p> : null}
        <button type="submit" disabled={pending} className="md:col-span-2 rounded-lg bg-[#c44b3c] py-2.5 font-medium text-white disabled:opacity-60">
          {pending ? "Saving…" : "Create trip"}
        </button>
      </form>

      {openTrips.length === 0 ? (
        <p className="text-sm text-[#8b9aab]">No open trips. Create one above. Closed trips are listed at the bottom.</p>
      ) : null}

      {openTrips.map((trip) => (
        <TripCard
          key={trip.id}
          trip={trip}
          fieldOptions={fieldOptions}
          onAssign={onAssign}
          onError={setError}
          onRefresh={() => router.refresh()}
        />
      ))}

      {closedTrips.length > 0 ? (
        <section>
          <h2 className="font-medium">Closed trips</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">Finished jobs kept as history. Hidden so this page stays on live work.</p>
          <button
            type="button"
            className="mt-3 rounded-lg border border-[#243041] px-3 py-2 text-sm"
            onClick={() => setShowClosed((value) => !value)}
          >
            {showClosed ? "Hide closed trips" : `Show closed trips (${closedTrips.length})`}
          </button>
          {showClosed ? (
            <div className="mt-4 space-y-8">
              {closedTrips.map((trip) => (
                <TripCard
                  key={trip.id}
                  trip={trip}
                  fieldOptions={fieldOptions}
                  onAssign={onAssign}
                  onError={setError}
                  onRefresh={() => router.refresh()}
                />
              ))}
            </div>
          ) : null}
        </section>
      ) : null}
    </div>
  );
}
