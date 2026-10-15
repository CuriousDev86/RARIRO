"use server";

/** Admin review queue for staff-origin transit reports (accept or return). */
import {
  AccountRole,
  AssignmentStatus,
  DEFAULT_TRANSIT_EVENTS,
  InvoiceOrigin,
  InvoiceStatus,
  NoticeKind,
  TripRole,
  defaultInvoiceTitle,
  parseEventDate,
  canAcceptInvoice,
  canAdminCreateOnBehalf,
  canDeleteAdminInvoice,
  canEditInvoice,
  canExport,
  canReturnInvoice,
  compareHistoryNewestFirst,
  compareJobThenLeg,
  compareShiftLegOrder,
  nextStatusAfterExport,
  personShiftInvoiceReady,
  shiftLabel,
  stayOutPaidUntilOccurredAt,
  tripIsLastShiftLeg,
  carTransitLayout,
  CarPosition,
  crewHasShiftInvoice,
  reportHours,
  shiftCarInvoiceBlocks,
  shiftCrews,
  type CarLegSeats,
  type ShiftCrew,
  type PairSeat,
  type ShiftCarBlock,
} from "@rariro/domain";
import { revalidatePath } from "next/cache";
import { AuthError, requireAdmin } from "@/lib/auth";
import { createServiceClient } from "@/lib/supabase/admin";
import { notifyInvoiceOwner } from "@/lib/notify-invoice-owner";
import { awaitingNextLegStart, invoiceTiming } from "@/lib/invoice-duty";
import type { SupabaseClient } from "@supabase/supabase-js";

export type InvoiceListItem = {
  id: string;
  origin: string;
  status: string;
  owner_id?: string;
  owner_name: string;
  owner_role: string;
  counterpart_name: string | null;
  counterpart_id?: string | null;
  car_position?: string | null;
  assignment_id?: string | null;
  trip_id?: string | null;
  trip_reference: string | null;
  route: string | null;
  job_date: string | null;
  trip_leg: number | null;
  shift_id?: string | null;
  include_home_base?: boolean;
  first_movement?: boolean;
  shift_label?: string | null;
  shift_invoice_ready?: boolean;
  title: string | null;
  return_reason: string | null;
  no_expenses: boolean;
  hourly_rate: number | null;
  events: { id?: string; label: string; location: string | null; occurred_at: string | null; odometer: number | null }[];
  expenses: { id?: string; details: string; location: string | null; occurred_at: string | null; amount: number }[];
  exported_at?: string | null;
  paid_until_occurred_at?: string | null;
  ready_at?: string | null;
  ready_hours?: number | null;
  files_separately?: boolean;
  /** Crews on this shift that get a shift invoice, with why each is blocked. Dashboard only. */
  shift_crews?: ShiftCrewSummary[];
  /** Exported report: bank details as they were on the printed copy. */
  printed_payment?: PaymentProfile | null;
};

type PrintedSnapshot = { invoice: InvoiceListItem; payment: PaymentProfile | null };

/** Fields that stay live on an exported report; everything else comes from the printed copy. */
function withPrintedCopy(live: InvoiceListItem, snap: PrintedSnapshot): InvoiceListItem {
  return {
    ...live,
    ...snap.invoice,
    id: live.id,
    status: live.status,
    exported_at: live.exported_at,
    shift_id: live.shift_id,
    shift_crews: live.shift_crews,
    shift_invoice_ready: live.shift_invoice_ready,
    printed_payment: snap.payment,
  };
}

async function applyPrintedSnapshots(supabase: SupabaseClient, invoices: InvoiceListItem[]): Promise<InvoiceListItem[]> {
  const exported = invoices.filter((i) => i.status === InvoiceStatus.Exported).map((i) => i.id);
  if (exported.length === 0) return invoices;
  const { data, error } = await supabase.from("invoices").select("id, printed_snapshot").in("id", exported);
  if (error) return invoices;
  const byId = new Map(
    (data ?? [])
      .filter((r) => r.printed_snapshot && (r.printed_snapshot as PrintedSnapshot).invoice)
      .map((r) => [r.id as string, r.printed_snapshot as PrintedSnapshot]),
  );
  return invoices.map((i) => {
    const snap = byId.get(i.id);
    return snap ? withPrintedCopy(i, snap) : i;
  });
}

export type ShiftCrewSummary = {
  key: string;
  firstPosition: string;
  /** Driver first, from the crew’s first leg. */
  names: string[];
  blocks: ShiftCarBlock[];
};

type InvoiceRow = Omit<InvoiceListItem, "events" | "expenses">;

type ShiftSeatRow = {
  id: string;
  trip_id: string | null;
  owner_id: string;
  owner_role: string;
  status: string;
  origin: string;
  assignment_id: string | null;
  car_position: string | null;
  files_separately: boolean | null;
  ready_at: string | null;
  ready_hours: number | null;
  backlog_dismissed_at: string | null;
};

function seatFromRow(row: { owner_role: string; status: string; ready_at?: string | null; files_separately?: boolean | null }, hours: number | null): PairSeat {
  return {
    role: row.owner_role,
    status: row.status as PairSeat["status"],
    readyAt: row.ready_at ?? null,
    filesSeparately: row.files_separately === true,
    hours,
  };
}

/** The crew’s reports leg by leg, in whichever car they sat on that leg. */
function crewLegSeats<R extends { owner_role: string }>(
  crew: ShiftCrew,
  reportsInCar: (carId: string) => R[],
  toSeat: (row: R) => PairSeat,
): CarLegSeats[] {
  return crew.legs.map((leg) => {
    const rows = reportsInCar(leg.carId);
    const driver = rows.find((r) => r.owner_role === TripRole.Driver);
    const passenger = rows.find((r) => r.owner_role === TripRole.Passenger);
    return {
      jobDate: leg.jobDate,
      leg: leg.leg,
      driver: driver ? toSeat(driver) : null,
      passenger: passenger ? toSeat(passenger) : null,
      passengerExpected: leg.passengerId != null,
    };
  });
}

type ShiftShape = {
  trips: { id: string; shift_id: string; leg: number; job_date: string | null }[];
  cars: { id: string; trip_id: string; position: string }[];
  assignments: { id: string; trip_id: string; car_id: string; user_id: string; trip_role: string; status: string }[];
};

function crewsOfShift(shiftId: string, shape: ShiftShape): ShiftCrew[] {
  const trips = shape.trips.filter((t) => t.shift_id === shiftId);
  const tripIds = new Set(trips.map((t) => t.id));
  return shiftCrews({
    trips: trips.map((t) => ({ id: t.id, leg: t.leg, jobDate: t.job_date })),
    cars: shape.cars.filter((c) => tripIds.has(c.trip_id)).map((c) => ({ id: c.id, tripId: c.trip_id, position: c.position })),
    assignments: shape.assignments
      .filter((a) => tripIds.has(a.trip_id))
      .map((a) => ({ tripId: a.trip_id, carId: a.car_id, userId: a.user_id, role: a.trip_role, status: a.status })),
  });
}

function crewNames(crew: ShiftCrew, nameById: Record<string, string>): string[] {
  const first = crew.legs[0];
  const order = [first?.driverId, first?.passengerId, ...crew.memberIds].filter((id): id is string => Boolean(id));
  return [...new Set(order)].map((id) => nameById[id] ?? "—");
}

async function attachBodies(supabase: SupabaseClient, rows: InvoiceRow[]): Promise<InvoiceListItem[]> {
  const ids = rows.map((r) => r.id);
  const [{ data: events }, { data: expenses }] = await Promise.all([
    ids.length
      ? supabase.from("invoice_events").select("id, invoice_id, label, location, occurred_at, odometer, sort_order").in("invoice_id", ids).order("sort_order")
      : Promise.resolve({ data: [] as { id: string; invoice_id: string; label: string; location: string | null; occurred_at: string | null; odometer: number | null }[] }),
    ids.length
      ? supabase.from("expenses").select("id, invoice_id, details, location, occurred_at, amount").in("invoice_id", ids)
      : Promise.resolve({ data: [] as { id: string; invoice_id: string; details: string; location: string | null; occurred_at: string | null; amount: number }[] }),
  ]);
  const eventsBy = new Map<string, InvoiceListItem["events"]>();
  for (const e of events ?? []) {
    const list = eventsBy.get(e.invoice_id) ?? [];
    list.push({
      id: e.id,
      label: e.label,
      location: e.location,
      occurred_at: e.occurred_at,
      odometer: e.odometer == null ? null : Number(e.odometer),
    });
    eventsBy.set(e.invoice_id, list);
  }
  const expensesBy = new Map<string, InvoiceListItem["expenses"]>();
  for (const e of expenses ?? []) {
    const list = expensesBy.get(e.invoice_id) ?? [];
    list.push({
      id: e.id,
      details: e.details,
      location: e.location,
      occurred_at: e.occurred_at,
      amount: Number(e.amount) || 0,
    });
    expensesBy.set(e.invoice_id, list);
  }
  return rows.map((row) => ({
    ...row,
    events: eventsBy.get(row.id) ?? [],
    expenses: expensesBy.get(row.id) ?? [],
  }));
}

async function attachShiftIds(supabase: SupabaseClient, invoices: InvoiceListItem[]): Promise<InvoiceListItem[]> {
  const tripIds = [...new Set(invoices.map((i) => i.trip_id).filter((id): id is string => Boolean(id)))];
  if (tripIds.length === 0) {
    return invoices.map((i) => ({
      ...i,
      shift_id: i.shift_id ?? null,
      include_home_base: true,
      first_movement: true,
      shift_invoice_ready: true,
    }));
  }
  const { data: own } = await supabase.from("trips").select("id, shift_id, leg, job_date, reference").in("id", tripIds);
  const shiftIds = [...new Set((own ?? []).map((t) => t.shift_id).filter((id): id is string => Boolean(id)))];
  const { data: siblings } = shiftIds.length
    ? await supabase.from("trips").select("id, shift_id, leg, job_date, reference").in("shift_id", shiftIds)
    : { data: [] as { id: string; shift_id: string; leg: number; job_date: string | null; reference: string }[] };
  const allTrips = siblings ?? [];
  const shiftTrips = allTrips.map((t) => ({ id: t.id, shiftId: t.shift_id, leg: t.leg }));
  const labelByShift = new Map<string, string>();
  for (const shiftId of shiftIds) {
    const trips = allTrips.filter((t) => t.shift_id === shiftId);
    labelByShift.set(
      shiftId,
      shiftLabel(trips.map((t) => ({ jobDate: t.job_date, leg: t.leg, reference: t.reference }))),
    );
  }
  const allTripIds = [...new Set(allTrips.map((t) => t.id))];
  const [{ data: asgs }, { data: shiftInvoices }, { data: cars }] = await Promise.all([
    allTripIds.length
      ? supabase.from("assignments").select("id, trip_id, car_id, user_id, trip_role, status").in("trip_id", allTripIds)
      : Promise.resolve({ data: [] as ShiftShape["assignments"] }),
    allTripIds.length
      ? supabase
          .from("invoices")
          .select(
            "id, trip_id, owner_id, owner_role, status, origin, assignment_id, car_position, files_separately, ready_at, ready_hours, backlog_dismissed_at",
          )
          .in("trip_id", allTripIds)
      : Promise.resolve({ data: [] as ShiftSeatRow[] }),
    allTripIds.length
      ? supabase.from("trip_cars").select("id, trip_id, position").in("trip_id", allTripIds)
      : Promise.resolve({ data: [] as { id: string; trip_id: string; position: string }[] }),
  ]);
  const assignments = (asgs ?? []).map((a) => ({
    id: a.id,
    tripId: a.trip_id,
    carId: a.car_id,
    userId: a.user_id,
    status: a.status as (typeof AssignmentStatus)[keyof typeof AssignmentStatus],
  }));
  const tripCars = (cars ?? []).map((c) => ({
    tripId: c.trip_id,
    carId: c.id,
    position: c.position as (typeof CarPosition)[keyof typeof CarPosition],
  }));
  const asgById = Object.fromEntries(assignments.map((a) => [a.id, a]));
  const carById = Object.fromEntries((cars ?? []).map((c) => [c.id, c]));
  const shiftTripRefs = allTrips.map((t) => ({ id: t.id, shiftId: t.shift_id, leg: t.leg }));
  const invoiceRows = (shiftInvoices ?? []).map((i) => ({
    tripId: i.trip_id,
    ownerId: i.owner_id,
    status: i.status,
  }));
  const seatRows = ((shiftInvoices ?? []) as ShiftSeatRow[]).filter(
    (i) => i.origin === InvoiceOrigin.Staff && i.assignment_id && !i.backlog_dismissed_at,
  );
  const shape: ShiftShape = { trips: allTrips, cars: cars ?? [], assignments: asgs ?? [] };
  const crewsByShift = new Map(shiftIds.map((id) => [id, crewsOfShift(id, shape).filter(crewHasShiftInvoice)]));
  const memberIds = [...new Set([...crewsByShift.values()].flat().flatMap((c) => c.memberIds))];
  const { data: members } = memberIds.length
    ? await supabase.from("profiles").select("id, full_name").in("id", memberIds)
    : { data: [] as { id: string; full_name: string }[] };
  const nameById = Object.fromEntries((members ?? []).map((p) => [p.id, p.full_name]));
  const crewSummaryByShift = new Map<string, ShiftCrewSummary[]>();
  for (const [shiftId, crews] of crewsByShift) {
    crewSummaryByShift.set(
      shiftId,
      crews.map((crew) => ({
        key: crew.key,
        firstPosition: crew.firstPosition,
        names: crewNames(crew, nameById),
        blocks: shiftCarInvoiceBlocks(
          crewLegSeats(
            crew,
            (carId) => seatRows.filter((r) => r.assignment_id && asgById[r.assignment_id]?.carId === carId),
            (row) => seatFromRow(row, row.ready_hours == null ? null : Number(row.ready_hours)),
          ),
        ),
      })),
    );
  }
  const metaByTrip = Object.fromEntries(
    (own ?? []).map((t) => [
      t.id,
      {
        shift_id: t.shift_id as string | null,
        last: tripIsLastShiftLeg({ id: t.id, shiftId: t.shift_id, leg: t.leg }, shiftTrips),
        label: t.shift_id ? labelByShift.get(t.shift_id) ?? null : null,
      },
    ]),
  );
  return invoices.map((i) => {
    const meta = i.trip_id ? metaByTrip[i.trip_id] : undefined;
    const ownerId = i.owner_id;
    const shiftTripIds = meta?.shift_id
      ? allTrips.filter((t) => t.shift_id === meta.shift_id).map((t) => t.id)
      : i.trip_id
        ? [i.trip_id]
        : [];
    const asg = i.assignment_id ? asgById[i.assignment_id] : undefined;
    const car = asg ? carById[asg.carId] : undefined;
    const carPosition = i.car_position ?? car?.position ?? null;
    const layout =
      i.trip_id && car && ownerId
        ? carTransitLayout({
            tripId: i.trip_id,
            userId: ownerId,
            carPosition: car.position as (typeof CarPosition)[keyof typeof CarPosition],
            shiftTrips: shiftTripRefs,
            tripCars,
            assignments,
          })
        : { firstMovement: (i.trip_leg ?? 1) <= 1, includeHomeBase: meta ? meta.last : true };
    return {
      ...i,
      car_position: carPosition,
      shift_id: meta?.shift_id ?? i.shift_id ?? null,
      include_home_base: layout.includeHomeBase,
      first_movement: layout.firstMovement,
      shift_label: meta?.label ?? null,
      shift_crews: meta?.shift_id ? crewSummaryByShift.get(meta.shift_id) : undefined,
      shift_invoice_ready: ownerId
        ? personShiftInvoiceReady({
            userId: ownerId,
            assignments,
            invoices: invoiceRows,
            tripIds: shiftTripIds,
          })
        : false,
    };
  });
}

async function applyLiveProfileNames(
  supabase: SupabaseClient,
  invoices: InvoiceListItem[],
): Promise<InvoiceListItem[]> {
  const ids = [
    ...new Set(
      invoices.flatMap((i) => [i.owner_id, i.counterpart_id].filter((id): id is string => Boolean(id))),
    ),
  ];
  if (ids.length === 0) return invoices;
  const { data: profiles } = await supabase.from("profiles").select("id, full_name").in("id", ids);
  const nameById = Object.fromEntries((profiles ?? []).map((p) => [p.id, p.full_name]));
  return invoices.map((i) => ({
    ...i,
    owner_name: (i.owner_id && nameById[i.owner_id]) || i.owner_name,
    counterpart_name:
      i.counterpart_id && nameById[i.counterpart_id] ? nameById[i.counterpart_id] : i.counterpart_name,
  }));
}

async function attachStayOutPaidUntil(
  supabase: SupabaseClient,
  invoices: InvoiceListItem[],
): Promise<InvoiceListItem[]> {
  const stayOut = invoices.filter((i) => i.include_home_base === false && i.owner_id && i.shift_id);
  if (stayOut.length === 0) {
    return invoices.map((i) => ({ ...i, paid_until_occurred_at: null }));
  }
  const shiftIds = [...new Set(stayOut.map((i) => i.shift_id!))];
  const ownerIds = [...new Set(stayOut.map((i) => i.owner_id!))];
  const { data: trips } = await supabase.from("trips").select("id, shift_id, job_date, leg").in("shift_id", shiftIds);
  const tripIds = (trips ?? []).map((t) => t.id);
  if (tripIds.length === 0) return invoices.map((i) => ({ ...i, paid_until_occurred_at: null }));
  const { data: sibs } = await supabase
    .from("invoices")
    .select("id, owner_id, trip_id, job_date, trip_leg")
    .in("trip_id", tripIds)
    .in("owner_id", ownerIds)
    .is("backlog_dismissed_at", null);
  const sibIds = (sibs ?? []).map((s) => s.id);
  const { data: events } = sibIds.length
    ? await supabase.from("invoice_events").select("invoice_id, label, occurred_at").in("invoice_id", sibIds)
    : { data: [] as { invoice_id: string; label: string; occurred_at: string | null }[] };
  const eventsByInv = new Map<string, { label: string; occurred_at: string | null }[]>();
  for (const e of events ?? []) {
    const list = eventsByInv.get(e.invoice_id) ?? [];
    list.push({ label: e.label, occurred_at: e.occurred_at });
    eventsByInv.set(e.invoice_id, list);
  }
  const tripById = Object.fromEntries((trips ?? []).map((t) => [t.id, t]));
  const reportsByOwnerShift = new Map<
    string,
    { jobDate: string | null; tripLeg: number | null; events: { label: string; occurred_at: string | null }[] }[]
  >();
  for (const s of sibs ?? []) {
    const trip = s.trip_id ? tripById[s.trip_id] : undefined;
    const shiftId = trip?.shift_id;
    if (!shiftId) continue;
    const key = `${s.owner_id}:${shiftId}`;
    const list = reportsByOwnerShift.get(key) ?? [];
    list.push({
      jobDate: s.job_date ?? trip?.job_date ?? null,
      tripLeg: s.trip_leg ?? trip?.leg ?? null,
      events: eventsByInv.get(s.id) ?? [],
    });
    reportsByOwnerShift.set(key, list);
  }
  return invoices.map((i) => {
    const key = i.owner_id && i.shift_id ? `${i.owner_id}:${i.shift_id}` : "";
    return {
      ...i,
      paid_until_occurred_at: stayOutPaidUntilOccurredAt({
        includeHomeBase: i.include_home_base !== false,
        jobDate: i.job_date,
        tripLeg: i.trip_leg,
        laterReports: reportsByOwnerShift.get(key) ?? [],
      }),
    };
  });
}

async function hydrateLive(supabase: SupabaseClient, rows: InvoiceRow[]): Promise<InvoiceListItem[]> {
  return attachStayOutPaidUntil(
    supabase,
    await attachShiftIds(supabase, await applyLiveProfileNames(supabase, await attachBodies(supabase, rows))),
  );
}

async function hydrateInvoices(supabase: SupabaseClient, rows: InvoiceRow[]): Promise<InvoiceListItem[]> {
  return applyPrintedSnapshots(supabase, await hydrateLive(supabase, rows));
}

const invoiceSelect =
  "id, origin, status, owner_id, owner_name, owner_role, counterpart_name, counterpart_id, assignment_id, trip_id, trip_reference, route, job_date, trip_leg, car_position, title, return_reason, no_expenses, hourly_rate, exported_at, ready_at, ready_hours, files_separately";

export async function listWorkingInvoices(): Promise<{ invoices: InvoiceListItem[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("invoices")
      .select(invoiceSelect)
      .eq("origin", InvoiceOrigin.Staff)
      .in("status", [InvoiceStatus.Draft, InvoiceStatus.InReview, InvoiceStatus.Returned, InvoiceStatus.Accepted])
      .is("backlog_dismissed_at", null)
      .order("job_date", { ascending: true, nullsFirst: false });
    if (error) return { invoices: [], error: error.message };
    const invoices = await hydrateInvoices(supabase, data ?? []);
    return {
      invoices: invoices.sort((a, b) => compareJobThenLeg({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg })),
      error: null,
    };
  } catch (e) {
    return { invoices: [], error: e instanceof Error ? e.message : "Failed to load invoices." };
  }
}

export async function listAdminInvoices(): Promise<{ invoices: InvoiceListItem[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("invoices")
      .select(invoiceSelect)
      .eq("origin", InvoiceOrigin.Admin)
      .neq("status", InvoiceStatus.Exported)
      .order("job_date", { ascending: true, nullsFirst: false });
    if (error) return { invoices: [], error: error.message };
    const invoices = await hydrateInvoices(supabase, data ?? []);
    return {
      invoices: invoices.sort((a, b) => compareJobThenLeg({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg })),
      error: null,
    };
  } catch (e) {
    return { invoices: [], error: e instanceof Error ? e.message : "Failed to load admin invoices." };
  }
}

function parseJobDate(raw: string): string | null {
  if (!raw.trim()) return null;
  return parseEventDate(raw);
}

/** "£1,200.50" → 1200.5; blank → 0; anything else (or negative) → null. */
function parsePounds(raw: string): number | null {
  const cleaned = raw.trim().replace(/^£/, "").replace(/,/g, "").trim();
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
}

export async function createAdminInvoice(form: {
  ownerId: string;
  ownerRole: string;
  jobDate: string;
  leg: string;
  reference: string;
  route: string;
  counterpartName: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();
    const role = form.ownerRole === TripRole.Passenger ? TripRole.Passenger : TripRole.Driver;
    if (!canAdminCreateOnBehalf({ id: user.id, accountRole: AccountRole.Admin }, role)) {
      return { ok: false, error: "Only an admin can create an invoice in someone’s name." };
    }
    const reference = form.reference.trim();
    if (!reference) return { ok: false, error: "Add the trip reference." };
    const { data: owner, error: ownerError } = await supabase
      .from("profiles")
      .select("id, full_name, account_role, hourly_rate")
      .eq("id", form.ownerId)
      .maybeSingle();
    if (ownerError || !owner) return { ok: false, error: ownerError?.message ?? "Person not found." };
    if (owner.account_role !== AccountRole.Field) return { ok: false, error: "File admin invoices in a field user’s name." };
    const jobDate = parseJobDate(form.jobDate);
    if (form.jobDate.trim() && !jobDate) return { ok: false, error: "Use the job date as DD/MM/YYYY." };
    const leg = Number(form.leg) || null;
    const title = defaultInvoiceTitle({
      jobDate,
      leg,
      reference,
      route: form.route.trim() || null,
    });
    const { data: invoice, error } = await supabase
      .from("invoices")
      .insert({
        origin: InvoiceOrigin.Admin,
        status: InvoiceStatus.Draft,
        owner_id: owner.id,
        owner_role: role,
        owner_name: owner.full_name,
        counterpart_name: form.counterpartName.trim() || null,
        trip_reference: reference,
        route: form.route.trim() || null,
        job_date: jobDate,
        trip_leg: leg,
        title,
        no_expenses: false,
        hourly_rate: owner.hourly_rate != null ? Number(owner.hourly_rate) : null,
        created_by: user.id,
      })
      .select("id")
      .single();
    if (error || !invoice) return { ok: false, error: error?.message ?? "Could not create admin invoice." };
    const { error: evError } = await supabase.from("invoice_events").insert(
      DEFAULT_TRANSIT_EVENTS.map((label, sort_order) => ({
        invoice_id: invoice.id,
        sort_order,
        label,
      })),
    );
    if (evError) return { ok: false, error: evError.message };
    revalidatePath("/invoices");
    revalidatePath("/exports");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not create admin invoice." };
  }
}

export async function saveAdminInvoice(form: {
  invoiceId: string;
  title: string;
  noExpenses: boolean;
  events: { id: string; location: string; occurred_at: string; odometer: string }[];
  expenses: { details: string; location: string; amount: string }[];
}): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();
    const { data: invoice } = await supabase
      .from("invoices")
      .select("id, origin, status, owner_id")
      .eq("id", form.invoiceId)
      .single();
    if (!invoice) return { ok: false, error: "Invoice not found." };
    if (
      !canEditInvoice(
        { id: user.id, accountRole: AccountRole.Admin },
        { origin: invoice.origin, status: invoice.status, ownerId: invoice.owner_id },
      )
    ) {
      return { ok: false, error: "This admin invoice cannot be edited." };
    }
    const lines = form.noExpenses ? [] : form.expenses.filter((e) => e.details.trim() || e.amount.trim());
    const amounts = lines.map((e) => parsePounds(e.amount));
    const bad = amounts.findIndex((a) => a == null);
    if (bad >= 0) {
      return { ok: false, error: `Expense “${lines[bad].details.trim() || bad + 1}”: use an amount like 12.50.` };
    }
    const { error } = await supabase
      .from("invoices")
      .update({ title: form.title.trim() || null, no_expenses: form.noExpenses })
      .eq("id", form.invoiceId);
    if (error) return { ok: false, error: error.message };
    for (const row of form.events) {
      const odometer = row.odometer.trim() ? Number(row.odometer) : null;
      const { error: evError } = await supabase
        .from("invoice_events")
        .update({
          location: row.location.trim() || null,
          occurred_at: row.occurred_at.trim()
            ? row.occurred_at.trim().length === 16
              ? `${row.occurred_at.trim()}:00`
              : row.occurred_at.trim()
            : null,
          odometer: odometer != null && Number.isFinite(odometer) ? odometer : null,
        })
        .eq("id", row.id);
      if (evError) return { ok: false, error: evError.message };
    }
    const { error: clearError } = await supabase.from("expenses").delete().eq("invoice_id", form.invoiceId);
    if (clearError) return { ok: false, error: clearError.message };
    if (lines.length) {
      const { error: exError } = await supabase.from("expenses").insert(
        lines.map((e, i) => ({
          invoice_id: form.invoiceId,
          details: e.details.trim() || "Expense",
          location: e.location.trim() || null,
          amount: amounts[i] ?? 0,
        })),
      );
      if (exError) return { ok: false, error: exError.message };
    }
    revalidatePath("/invoices");
    revalidatePath("/exports");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not save admin invoice." };
  }
}

export async function listAcceptedForExport(): Promise<{ invoices: InvoiceListItem[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("invoices")
      .select(invoiceSelect)
      .eq("origin", InvoiceOrigin.Staff)
      .eq("status", InvoiceStatus.Accepted)
      .is("backlog_dismissed_at", null);
    if (error) return { invoices: [], error: error.message };
    const invoices = await hydrateInvoices(supabase, data ?? []);
    return {
      invoices: invoices.sort((a, b) => compareJobThenLeg({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg })),
      error: null,
    };
  } catch (e) {
    return { invoices: [], error: e instanceof Error ? e.message : "Failed to load exports." };
  }
}

export async function listExportedInvoices(): Promise<{ invoices: InvoiceListItem[]; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("invoices")
      .select(invoiceSelect)
      .eq("status", InvoiceStatus.Exported);
    if (error) return { invoices: [], error: error.message };
    const invoices = await hydrateInvoices(supabase, data ?? []);
    return {
      invoices: invoices.sort((a, b) =>
        compareHistoryNewestFirst({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg }),
      ),
      error: null,
    };
  } catch (e) {
    return { invoices: [], error: e instanceof Error ? e.message : "Failed to load exported invoices." };
  }
}

export async function getInvoiceForExport(invoiceId: string): Promise<{ invoice: InvoiceListItem | null; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase.from("invoices").select(invoiceSelect).eq("id", invoiceId).maybeSingle();
    if (error) return { invoice: null, error: error.message };
    if (!data) return { invoice: null, error: "Invoice not found." };
    const [invoice] = await hydrateInvoices(supabase, [data]);
    if (invoice.counterpart_name) return { invoice, error: null };
    if (!invoice.assignment_id) return { invoice, error: null };
    const { data: asg } = await supabase.from("assignments").select("id, car_id").eq("id", invoice.assignment_id).maybeSingle();
    if (!asg) return { invoice, error: null };
    const { data: other } = await supabase
      .from("assignments")
      .select("user_id")
      .eq("car_id", asg.car_id)
      .neq("id", asg.id)
      .in("status", ["pending_accept", "accepted", "live", "completed"])
      .maybeSingle();
    if (!other?.user_id || other.user_id === (data as { owner_id?: string }).owner_id) return { invoice, error: null };
    const { data: profile } = await supabase.from("profiles").select("full_name").eq("id", other.user_id).maybeSingle();
    if (!profile?.full_name) return { invoice, error: null };
    await supabase
      .from("invoices")
      .update({ counterpart_id: other.user_id, counterpart_name: profile.full_name })
      .eq("id", invoice.id);
    return { invoice: { ...invoice, counterpart_name: profile.full_name }, error: null };
  } catch (e) {
    return { invoice: null, error: e instanceof Error ? e.message : "Failed to load invoice." };
  }
}

export type PaymentProfile = {
  id: string;
  full_name: string;
  bank_account_name: string | null;
  bank_sort_code: string | null;
  bank_account_number: string | null;
};

export async function getPaymentProfiles(ids: string[]): Promise<PaymentProfile[]> {
  const unique = [...new Set(ids.filter(Boolean))];
  if (unique.length === 0) return [];
  const { supabase } = await requireAdmin();
  const { data } = await supabase
    .from("profiles")
    .select("id, full_name, bank_account_name, bank_sort_code, bank_account_number")
    .in("id", unique);
  return (data ?? []).map((p) => ({
    id: p.id,
    full_name: p.full_name,
    bank_account_name: p.bank_account_name,
    bank_sort_code: p.bank_sort_code,
    bank_account_number: p.bank_account_number,
  }));
}

/** Bank details for a PDF: the printed copy for exported reports, live profile otherwise. */
export async function paymentProfilesFor(invoices: InvoiceListItem[]): Promise<PaymentProfile[]> {
  const frozen = new Map<string, PaymentProfile>();
  for (const i of invoices) {
    if (i.owner_id && i.printed_payment && !frozen.has(i.owner_id)) frozen.set(i.owner_id, i.printed_payment);
  }
  const liveIds = [...new Set(invoices.map((i) => i.owner_id).filter((id): id is string => Boolean(id) && !frozen.has(id!)))];
  return [...frozen.values(), ...(await getPaymentProfiles(liveIds))];
}

/** Every report a person has, any status — for keeping records before their account is deleted. */
export async function listInvoicesForOwner(
  ownerId: string,
): Promise<{ invoices: InvoiceListItem[]; ownerName: string | null; error: string | null }> {
  try {
    const { supabase } = await requireAdmin();
    const [{ data, error }, { data: owner }] = await Promise.all([
      supabase.from("invoices").select(invoiceSelect).eq("owner_id", ownerId),
      supabase.from("profiles").select("full_name").eq("id", ownerId).maybeSingle(),
    ]);
    if (error) return { invoices: [], ownerName: owner?.full_name ?? null, error: error.message };
    const invoices = await hydrateInvoices(supabase, data ?? []);
    return {
      invoices: invoices.sort((a, b) =>
        compareJobThenLeg({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg }),
      ),
      ownerName: owner?.full_name ?? null,
      error: null,
    };
  } catch (e) {
    return { invoices: [], ownerName: null, error: e instanceof Error ? e.message : "Failed to load reports." };
  }
}

export type ShiftCrewInvoice = {
  invoices: InvoiceListItem[];
  crew: ShiftCrew | null;
  names: string[];
  ready: boolean;
  blocks: ShiftCarBlock[];
  error: string | null;
};

/** One crew’s shift invoice: the legs those people did together, in whichever car. */
export async function getShiftCrewInvoices(shiftId: string, crewKey: string): Promise<ShiftCrewInvoice> {
  const empty = { invoices: [], crew: null, names: [], ready: false, blocks: [] };
  try {
    const { supabase } = await requireAdmin();
    const { data: trips, error: tripError } = await supabase
      .from("trips")
      .select("id, shift_id, leg, job_date")
      .eq("shift_id", shiftId);
    if (tripError) return { ...empty, error: tripError.message };
    const tripIds = (trips ?? []).map((t) => t.id);
    if (tripIds.length === 0) return { ...empty, error: "Shift not found." };
    const [{ data, error }, { data: cars }, { data: asgs }] = await Promise.all([
      supabase.from("invoices").select(invoiceSelect).in("trip_id", tripIds).is("backlog_dismissed_at", null),
      supabase.from("trip_cars").select("id, trip_id, position").in("trip_id", tripIds),
      supabase.from("assignments").select("id, trip_id, car_id, user_id, trip_role, status").in("trip_id", tripIds),
    ]);
    if (error) return { ...empty, error: error.message };
    const crew = crewsOfShift(shiftId, { trips: trips ?? [], cars: cars ?? [], assignments: asgs ?? [] }).find(
      (c) => c.key === crewKey,
    );
    if (!crew) return { ...empty, error: "This crew is not on the shift." };
    const carOfAssignment = Object.fromEntries((asgs ?? []).map((a) => [a.id, a.car_id]));
    const crewCars = new Set(crew.legs.map((l) => l.carId));
    const inCrew = (await hydrateInvoices(supabase, data ?? [])).filter(
      (i) =>
        i.origin === InvoiceOrigin.Staff &&
        i.assignment_id &&
        crewCars.has(carOfAssignment[i.assignment_id]) &&
        i.owner_id &&
        crew.memberIds.includes(i.owner_id),
    );
    const blocks = shiftCarInvoiceBlocks(
      crewLegSeats(
        crew,
        (carId) => inCrew.filter((i) => i.assignment_id && carOfAssignment[i.assignment_id] === carId),
        (inv) => seatFromRow(inv, awaitingNextLegStart(inv) ? null : reportHours(invoiceTiming(inv))),
      ),
    );
    const invoices = inCrew
      .filter((i) => !i.files_separately)
      .sort((a, b) =>
        compareShiftLegOrder({ jobDate: a.job_date, leg: a.trip_leg }, { jobDate: b.job_date, leg: b.trip_leg }),
      );
    const nameById = Object.fromEntries(invoices.map((i) => [i.owner_id as string, i.owner_name]));
    return {
      invoices,
      crew,
      names: crewNames(crew, nameById),
      ready: blocks.length === 0 && crewHasShiftInvoice(crew) && invoices.length > 0,
      blocks,
      error: null,
    };
  } catch (e) {
    return { ...empty, error: e instanceof Error ? e.message : "Failed to load shift invoice." };
  }
}

/** The driver and passenger of one car on one leg, filed together. */
export async function getCarLegInvoices(
  tripId: string,
  carPosition: string,
): Promise<{ invoices: InvoiceListItem[]; ready: boolean; error: string | null }> {
  try {
    if (carPosition !== CarPosition.Lead && carPosition !== CarPosition.Rear) {
      return { invoices: [], ready: false, error: "A car is lead or rear." };
    }
    const { supabase } = await requireAdmin();
    const { data, error } = await supabase
      .from("invoices")
      .select(invoiceSelect)
      .eq("trip_id", tripId)
      .eq("origin", InvoiceOrigin.Staff)
      .eq("files_separately", false)
      .not("assignment_id", "is", null)
      .is("backlog_dismissed_at", null);
    if (error) return { invoices: [], ready: false, error: error.message };
    const invoices = (await hydrateInvoices(supabase, data ?? []))
      .filter((i) => i.car_position === carPosition)
      .sort((a, b) => (a.owner_role === TripRole.Driver ? -1 : b.owner_role === TripRole.Driver ? 1 : 0));
    const ready =
      invoices.length > 0 &&
      invoices.every((i) => i.status === InvoiceStatus.Accepted || i.status === InvoiceStatus.Exported);
    return { invoices, ready, error: null };
  } catch (e) {
    return { invoices: [], ready: false, error: e instanceof Error ? e.message : "Failed to load this car’s reports." };
  }
}

export async function markInvoicesExported(invoiceIds: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  for (const id of [...new Set(invoiceIds)]) {
    const result = await markInvoiceExported(id);
    if (!result.ok) return result;
  }
  return { ok: true };
}

export async function acceptInvoices(invoiceIds: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  for (const id of [...new Set(invoiceIds)]) {
    const result = await acceptInvoice(id);
    if (!result.ok) return result;
  }
  return { ok: true };
}

/** Returning a pair sends both seats back; each has to press Ready again. */
export async function returnInvoices(
  invoiceIds: string[],
  reason: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  for (const id of [...new Set(invoiceIds)]) {
    const result = await returnInvoice(id, reason);
    if (!result.ok) return result;
  }
  return { ok: true };
}

export async function deleteAdminInvoice(invoiceId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { user } = await requireAdmin();
    const service = createServiceClient();
    const { data: invoice, error: loadError } = await service
      .from("invoices")
      .select("id, origin")
      .eq("id", invoiceId)
      .maybeSingle();
    if (loadError || !invoice) return { ok: false, error: loadError?.message ?? "Invoice not found." };
    if (
      !canDeleteAdminInvoice(
        { id: user.id, accountRole: AccountRole.Admin },
        { origin: invoice.origin as typeof InvoiceOrigin.Admin | typeof InvoiceOrigin.Staff },
      )
    ) {
      return { ok: false, error: "Only admin-created invoices can be deleted." };
    }
    const { error } = await service.from("invoices").delete().eq("id", invoiceId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/invoices");
    revalidatePath("/exports");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not delete invoice." };
  }
}

export async function markInvoiceExported(
  invoiceId: string,
  opts?: { notify?: boolean },
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();
    const { data: invoice } = await supabase
      .from("invoices")
      .select("id, origin, status, owner_id, title, trip_reference")
      .eq("id", invoiceId)
      .single();
    if (!invoice) return { ok: false, error: "Invoice not found." };
    if (invoice.status === InvoiceStatus.Exported) return { ok: true };
    if (!canExport({ id: user.id, accountRole: AccountRole.Admin }, invoice)) {
      return { ok: false, error: "This invoice cannot be exported yet." };
    }
    const next = nextStatusAfterExport(invoice);
    const { data: row } = await supabase.from("invoices").select(invoiceSelect).eq("id", invoiceId).single();
    const [printed] = row ? await hydrateLive(supabase, [row]) : [];
    if (!printed) return { ok: false, error: "Could not read the report to save the printed copy." };
    const [payment] = await getPaymentProfiles(invoice.owner_id ? [invoice.owner_id] : []);
    const { shift_crews: _crews, ...frozen } = printed;
    const snapshot: PrintedSnapshot = { invoice: frozen, payment: payment ?? null };
    const { error } = await supabase
      .from("invoices")
      .update({
        status: next.status,
        export_kind: next.exportKind,
        exported_at: new Date().toISOString(),
        exported_by: user.id,
        printed_snapshot: snapshot,
      })
      .eq("id", invoiceId);
    if (error) {
      return {
        ok: false,
        error: error.message.includes("printed_snapshot")
          ? "Run SQL 0045 in Supabase so the printed copy can be saved, then print again."
          : error.message,
      };
    }
    if (opts?.notify !== false) {
      await notifyInvoiceOwner({
        supabase,
        actorId: user.id,
        ownerId: invoice.owner_id,
        invoiceId,
        invoiceLabel: invoice.title || invoice.trip_reference || "Transit report",
        kind: NoticeKind.InvoiceExported,
      }).catch(() => undefined);
    }
    revalidatePath("/exports");
    revalidatePath("/invoices");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not export invoice." };
  }
}

export async function markShiftCrewExported(
  shiftId: string,
  crewKey: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { supabase, user } = await requireAdmin();
  const { invoices, ready, error } = await getShiftCrewInvoices(shiftId, crewKey);
  if (error) return { ok: false, error };
  if (!ready) {
    return { ok: false, error: "Waiting for remaining legs for this crew. Accept those reports, or retract someone from later legs if they dropped out." };
  }
  const exportable = invoices.filter((i) => i.status === InvoiceStatus.Accepted || i.status === InvoiceStatus.Exported);
  if (exportable.length === 0) {
    return { ok: false, error: "Accept the reports on Invoices before printing the shift invoice." };
  }
  const pending = exportable.filter((i) => i.status !== InvoiceStatus.Exported);
  for (const inv of pending) {
    const result = await markInvoiceExported(inv.id, { notify: false });
    if (!result.ok) return result;
  }
  if (pending.length > 0) {
    const label =
      invoices[0]?.shift_label ||
      shiftLabel(
        invoices.map((i) => ({
          jobDate: i.job_date,
          leg: i.trip_leg || 1,
          reference: i.trip_reference ?? "",
        })),
      );
    const owners = [...new Set(pending.map((i) => i.owner_id).filter((id): id is string => Boolean(id)))];
    for (const ownerId of owners) {
      const theirs = pending.find((i) => i.owner_id === ownerId) ?? pending[0];
      await notifyInvoiceOwner({
        supabase,
        actorId: user.id,
        ownerId,
        invoiceId: theirs.id,
        invoiceLabel: label,
        kind: NoticeKind.InvoiceExported,
        shift: true,
      }).catch(() => undefined);
    }
  }
  return { ok: true };
}

async function acceptInvoice(invoiceId: string): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();
    const { data: invoice } = await supabase.from("invoices").select("id, origin, status").eq("id", invoiceId).single();
    if (!invoice) return { ok: false, error: "Invoice not found." };
    if (!canAcceptInvoice({ id: user.id, accountRole: AccountRole.Admin }, invoice)) {
      return { ok: false, error: "This invoice is not waiting for review." };
    }
    const { error } = await supabase.from("invoices").update({ status: InvoiceStatus.Accepted, return_reason: null }).eq("id", invoiceId);
    if (error) return { ok: false, error: error.message };
    revalidatePath("/invoices");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not accept invoice." };
  }
}

async function returnInvoice(
  invoiceId: string,
  reason: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  try {
    const { supabase, user } = await requireAdmin();
    const trimmed = reason.trim();
    if (!trimmed) return { ok: false, error: "A return reason is required." };
    const { data: invoice } = await supabase
      .from("invoices")
      .select("id, origin, status, owner_id, title, trip_reference")
      .eq("id", invoiceId)
      .single();
    if (!invoice) return { ok: false, error: "Invoice not found." };
    if (!canReturnInvoice({ id: user.id, accountRole: AccountRole.Admin }, invoice)) {
      return { ok: false, error: "This invoice is not waiting for review." };
    }
    const { error } = await supabase
      .from("invoices")
      .update({ status: InvoiceStatus.Returned, return_reason: trimmed })
      .eq("id", invoiceId);
    if (error) return { ok: false, error: error.message };
    await notifyInvoiceOwner({
      supabase,
      actorId: user.id,
      ownerId: invoice.owner_id,
      invoiceId,
      invoiceLabel: invoice.title || invoice.trip_reference || "Transit report",
      kind: NoticeKind.InvoiceReturned,
      reason: trimmed,
    }).catch(() => undefined);
    revalidatePath("/invoices");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof AuthError || e instanceof Error ? e.message : "Could not return invoice." };
  }
}
