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
        lead="Jobs for the field team. Create a trip here; they see it on the phone, accept it, then start."
        steps={[
          "Add people on People if you have not already.",
          "Create a trip below (reference, leg, cars, driver and passenger).",
          "They accept on the phone. When everyone on the trip has accepted, they can start.",
        ]}
      />
      {error ? <p className="mt-4 text-sm text-[#c44b3c]">{error}</p> : null}
      <TripOps trips={trips} fieldUsers={people} />
    </section>
  );
}
