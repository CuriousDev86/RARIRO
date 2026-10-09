import { listPeople } from "@/app/actions/people";
import { requireAdmin } from "@/lib/auth";
import { CreatePersonForm } from "./create-person-form";
import { PeopleTable } from "./people-table";

export default async function PeoplePage() {
  const { profile } = await requireAdmin();
  const { people, error } = await listPeople();

  return (
    <section>
      <h1 className="text-2xl font-semibold">People</h1>
      <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">
        Create admin or field accounts only. Driver or passenger is set when you assign them to a trip car. You set
        their first password. Contact, personal car, and bank are visible here; other field users cannot see them.
        Delete removes that person’s login, profile, and their own invoices — not other people’s reports.
      </p>
      {error ? <p className="mt-4 text-sm text-[#c44b3c]">{error}</p> : null}
      <CreatePersonForm />
      <PeopleTable people={people} currentUserId={profile.id} />
    </section>
  );
}
