"use client";

import {
  assignmentOccupiesSeat,
  canCloseShiftAsHistory,
  canCloseTripAsHistory,
  canDiscardIncompleteTrip,
  carJobStatus,
  continuingUserIds,
  formatJobDate,
  groupByShiftId,
  nextShiftLeg,
  shiftIsClosed,
  shiftLabel,
} from "@rariro/domain";
import { StatusPill } from "@/components/status-pill";
import {
  assignSeat,
  closeShift,
  closeTrip,
  createNextLeg,
  createTrip,
  deleteTrip,
  deleteUnusedTrip,
  discardIncompleteTrip,
  retractAssignment,
  type TripListItem,
} from "@/app/actions/trips";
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
  continuesNames,
  onAssign,
  onError,
  onRefresh,
}: {
  trip: TripListItem;
  fieldOptions: PersonRow[];
  continuesNames?: string[];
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
          {continuesNames && continuesNames.length > 0 ? (
            <p className="mt-1 text-sm text-[#7dcca0]">Continues from last leg: {continuesNames.join(", ")}</p>
          ) : null}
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
        {trip.assignments.length > 0 ? (
          <button
            type="button"
            className="text-sm text-[#c44b3c] underline"
            onClick={async () => {
              const ok = window.confirm(
                `Delete ${trip.reference}? This removes the trip from every account, including Live, and it will not appear on Past jobs. Seats and invoices filed on it are deleted. Other people’s reports that only named this job as a partner stay. This cannot be undone.`,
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
                            const ok = window.confirm(
                              `Unassign ${s.full_name} from this leg? If they already sent earlier legs, those can be accepted and printed as their shift invoice. A live seat cannot be unassigned — they must Drop this job on the phone.`,
                            );
                            if (!ok) return;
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
  const [showNewShift, setShowNewShift] = useState(true);
  const shifts = groupByShiftId(trips.map((t) => ({ ...t, shiftId: t.shift_id })));
  const openShifts = shifts.filter((g) => !shiftIsClosed(g.trips)).slice().reverse();
  const closedShifts = shifts.filter((g) => shiftIsClosed(g.trips));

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
    setShowNewShift(false);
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
      <section className="sticky top-0 z-20 space-y-3 border-b border-[#243041] bg-[#0c1117] py-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-medium">New shift — Leg 1</h2>
            <p className="mt-1 text-sm text-[#8b9aab]">Stays at the top. Hide it when you are working through open shifts.</p>
          </div>
          <button
            type="button"
            className="rounded-lg border border-[#243041] px-3 py-2 text-sm"
            onClick={() => setShowNewShift((value) => !value)}
          >
            {showNewShift ? "Hide new shift" : "Show new shift"}
          </button>
        </div>
      {showNewShift ? (
      <form onSubmit={onCreate} className="grid gap-3 rounded-xl border border-[#243041] bg-[#151c24] p-5 md:grid-cols-2">
        <p className="md:col-span-2 text-sm text-[#8b9aab]">
          This starts a duty. Each leg has its own reference, date, and route. Stay-out jobs add Leg 2 on the shift
          below. One car is Rear. Two cars are Lead + Rear. Each car needs a driver and a passenger.
        </p>
        <label className="text-sm md:col-span-2">
          Trip reference
          <input name="reference" required placeholder="A22040 // INTL-408" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
        </label>
        <label className="text-sm md:col-span-2">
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
        <button type="submit" disabled={pending} className="md:col-span-2 rounded-lg bg-[#c44b3c] py-2.5 font-medium text-white disabled:opacity-60">
          {pending ? "Saving…" : "Create Leg 1"}
        </button>
      </form>
      ) : null}
      {error ? <p className="text-sm text-[#c44b3c]">{error}</p> : null}
      </section>

      {openShifts.length === 0 ? (
        <p className="text-sm text-[#8b9aab]">
          No open shifts. {showNewShift ? "Create Leg 1 above." : "Show new shift at the top to create Leg 1."} Completed
          shifts are listed at the bottom.
        </p>
      ) : null}

      {openShifts.map((group) => (
        <ShiftBoard
          key={group.shiftId}
          trips={group.trips}
          fieldOptions={fieldOptions}
          onAssign={onAssign}
          onError={setError}
          onRefresh={() => router.refresh()}
        />
      ))}

      {closedShifts.length > 0 ? (
        <section>
          <h2 className="font-medium">Completed shifts</h2>
          <p className="mt-2 text-sm text-[#8b9aab]">Finished duties kept as history. Hidden so this page stays on live work.</p>
          <button
            type="button"
            className="mt-3 rounded-lg border border-[#243041] px-3 py-2 text-sm"
            onClick={() => setShowClosed((value) => !value)}
          >
            {showClosed ? "Hide completed shifts" : `Show completed shifts (${closedShifts.length})`}
          </button>
          {showClosed ? (
            <div className="mt-4 space-y-8">
              {closedShifts.map((group) => (
                <ShiftBoard
                  key={group.shiftId}
                  trips={group.trips}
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

function ShiftBoard({
  trips,
  fieldOptions,
  onAssign,
  onError,
  onRefresh,
}: {
  trips: TripListItem[];
  fieldOptions: PersonRow[];
  onAssign: (e: React.FormEvent<HTMLFormElement>, tripId: string) => Promise<void>;
  onError: (message: string | null) => void;
  onRefresh: () => void;
}) {
  const ordered = trips.slice().sort((a, b) => a.leg - b.leg);
  const shiftId = ordered[0]?.shift_id;
  const open = !shiftIsClosed(ordered);
  const canCloseShift = canCloseShiftAsHistory(
    ordered.map((t) => ({
      status: t.status,
      assignments: t.assignments.map((a) => ({ status: a.status })),
    })),
  );
  return (
    <section className="space-y-4 rounded-xl border border-[#243041] p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-[#c44b3c]">Shift</p>
          <h2 className="mt-1 font-medium">
            {shiftLabel(ordered.map((t) => ({ jobDate: t.job_date, leg: t.leg, reference: t.reference })))}
          </h2>
          <p className="mt-1 text-sm text-[#8b9aab]">
            {ordered.length === 1 ? "One leg so far." : `${ordered.length} legs.`} Each has its own reference. Crew can
            change between legs.
          </p>
        </div>
        {open && shiftId && canCloseShift.ok ? (
          <button
            type="button"
            className="rounded-lg border border-[#243041] px-3 py-2 text-sm"
            onClick={async () => {
              const result = await closeShift(shiftId);
              if (!result.ok) onError(result.error);
              else onRefresh();
            }}
          >
            Close shift
          </button>
        ) : null}
      </div>
      {ordered.map((trip, index) => {
        const prev = index > 0 ? ordered[index - 1] : null;
        const continues = prev
          ? continuingUserIds(
              prev.assignments.map((a) => ({ userId: a.user_id, status: a.status })),
              trip.assignments.map((a) => ({ userId: a.user_id, status: a.status })),
            )
          : [];
        const names = continues
          .map((id) => trip.assignments.find((a) => a.user_id === id)?.full_name)
          .filter((n): n is string => Boolean(n));
        return (
          <TripCard
            key={trip.id}
            trip={trip}
            fieldOptions={fieldOptions}
            continuesNames={names}
            onAssign={onAssign}
            onError={onError}
            onRefresh={onRefresh}
          />
        );
      })}
      {open && shiftId ? (
        <NextLegForm
          shiftId={shiftId}
          nextLeg={nextShiftLeg(ordered)}
          previous={ordered[ordered.length - 1]}
          fieldOptions={fieldOptions}
          onError={onError}
          onRefresh={onRefresh}
        />
      ) : null}
    </section>
  );
}

function NextLegForm({
  shiftId,
  nextLeg,
  previous,
  fieldOptions,
  onError,
  onRefresh,
}: {
  shiftId: string;
  nextLeg: number;
  previous: TripListItem;
  fieldOptions: PersonRow[];
  onError: (message: string | null) => void;
  onRefresh: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [carCount, setCarCount] = useState<1 | 2>(previous.cars.length === 2 ? 2 : 1);
  const occupying = previous.assignments.filter((a) => assignmentOccupiesSeat(a.status));
  const rear = previous.cars.find((c) => c.position === "rear");
  const lead = previous.cars.find((c) => c.position === "lead");
  const prevRearDriver = occupying.find((a) => a.car_id === rear?.id && a.trip_role === "driver")?.user_id ?? "";
  const prevRearPassenger = occupying.find((a) => a.car_id === rear?.id && a.trip_role === "passenger")?.user_id ?? "";
  const prevLeadDriver = occupying.find((a) => a.car_id === lead?.id && a.trip_role === "driver")?.user_id ?? "";
  const prevLeadPassenger = occupying.find((a) => a.car_id === lead?.id && a.trip_role === "passenger")?.user_id ?? "";
  const [rearDriverId, setRearDriverId] = useState(prevRearDriver);
  const [leadDriverId, setLeadDriverId] = useState(prevLeadDriver);

  if (!open) {
    return (
      <button
        type="button"
        className="rounded-lg border border-[#243041] px-3 py-2 text-sm"
        onClick={() => setOpen(true)}
      >
        Add Leg {nextLeg} — same shift, new reference
      </button>
    );
  }

  return (
    <form
      className="grid gap-3 rounded-xl border border-[#243041] bg-[#151c24] p-5 md:grid-cols-2"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        setPending(true);
        onError(null);
        const fd = new FormData(form);
        const result = await createNextLeg(shiftId, {
          reference: String(fd.get("reference") ?? ""),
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
          onError(result.error);
          return;
        }
        setOpen(false);
        onRefresh();
      }}
    >
      <h3 className="md:col-span-2 font-medium">Leg {nextLeg}</h3>
      <p className="md:col-span-2 text-sm text-[#8b9aab]">
        Own reference, date, and route. Seats start as the last leg so you can keep a driver and change the passenger
        or car pair.
      </p>
      <label className="text-sm md:col-span-2">
        Trip reference
        <input name="reference" required className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
      </label>
      <label className="text-sm">
        Job date
        <input name="jobDate" type="date" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
      </label>
      <label className="text-sm">
        Route
        <input name="route" className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2" />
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
          <p className="md:col-span-2 font-medium">Lead car</p>
          <label className="text-sm">
            Lead driver
            <select
              name="leadDriverId"
              required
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
          </label>
          <label className="text-sm">
            Lead passenger
            <select name="leadPassengerId" required defaultValue={prevLeadPassenger} className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2">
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
        <p className="md:col-span-2 font-medium">Rear car</p>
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
        </label>
        <label className="text-sm">
          Rear passenger
          <select name="rearPassengerId" required defaultValue={prevRearPassenger} className="mt-1 w-full rounded-lg border border-[#243041] bg-[#0c1117] px-3 py-2">
            <option value="">Select passenger…</option>
            {fieldOptions.map((u) => (
              <option key={u.id} value={u.id}>
                {u.full_name}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="md:col-span-2 flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className="rounded-lg bg-[#c44b3c] px-3 py-2 text-sm font-medium text-white disabled:opacity-60">
          {pending ? "Saving…" : `Create Leg ${nextLeg}`}
        </button>
        <button type="button" className="rounded-lg border border-[#243041] px-3 py-2 text-sm" onClick={() => setOpen(false)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
