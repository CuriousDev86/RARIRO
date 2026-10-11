import { listPeople } from "@/app/actions/people";
import { listTrips } from "@/app/actions/trips";
import { PageIntro } from "@/components/page-intro";
import { TripOps } from "./trip-ops";

export default async function TripsPage() {
  const [{ trips, error }, { people }] = await Promise.all([listTrips(), listPeople()]);

  return (
    <section>
      <PageIntro
        title="Trips"
        lead="Jobs for the field team. A new trip is Leg 1 of a shift. Stay-out work is Leg 2, 3… on that shift — each with its own reference, date, and route."
        steps={[
          "Add people on People if you have not already.",
          "Create Leg 1 below. They all accept on the phone. Anyone can start — both cars go live together.",
          "If they stay out, Add the next leg on that shift. They can accept it early. They cannot start it until Leg 1 is completed. If someone drops out, Unassign them from later legs so their shift invoice can be printed.",
        ]}
      />
      {error ? <p className="mt-4 text-sm text-[#c44b3c]">{error}</p> : null}
      <TripOps trips={trips} fieldUsers={people} />
    </section>
  );
}
