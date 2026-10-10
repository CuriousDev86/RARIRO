import { listPeople } from "@/app/actions/people";
import { PageIntro } from "@/components/page-intro";
import { requireAdmin } from "@/lib/auth";
import { CreatePersonForm } from "./create-person-form";
import { PeopleTable } from "./people-table";

export default async function PeoplePage() {
  const { profile } = await requireAdmin();
  const { people, error } = await listPeople();

  return (
    <section>
      <PageIntro
        title="People"
        lead="Accounts for this company. Field staff use the phone app. Office staff use this website. Driver or passenger is chosen on each trip, not here."
        steps={[
          "Create a field account with a first password and hourly rate.",
          "They log in on the phone and add phone, personal car, and bank on Your details.",
          "You can later Edit name and email, change the rate, or Delete the account.",
        ]}
      />
      {error ? <p className="mt-4 text-sm text-[#c44b3c]">{error}</p> : null}
      <CreatePersonForm />
      <PeopleTable people={people} currentUserId={profile.id} />
    </section>
  );
}
