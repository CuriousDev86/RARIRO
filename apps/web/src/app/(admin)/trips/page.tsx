import { listPeople } from "@/app/actions/people";
import { listTrips } from "@/app/actions/trips";
import { TripOps } from "./trip-ops";

export default async function TripsPage() {
  const [{ trips, error }, { people }] = await Promise.all([listTrips(), listPeople()]);

  return (
    <section>
      <h1 className="text-2xl font-semibold">Trips</h1>
      <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">
        Create a trip with a customer/INTL reference. Reuse that reference on later legs. Lists are ordered by job
        date, soonest first. Field users can accept several trips; only one is Live at a time.
      </p>
      {error ? <p className="mt-4 text-sm text-[#c44b3c]">{error}</p> : null}
      <TripOps trips={trips} fieldUsers={people} />
    </section>
  );
}
