export default function PeoplePage() {
  return (
    <section>
      <h1 className="text-2xl font-semibold">People</h1>
      <p className="mt-2 max-w-2xl text-sm text-[#8b9aab]">
        Only an admin can create another admin, a driver, or a passenger. You set their first password. They can
        optionally change it on first login, and later in Settings. Field accounts cannot be promoted to admin.
      </p>
    </section>
  );
}
