import {
  AccountRole,
  InvoiceStatus,
  TripRole,
  canMarkReady,
  canOfferCopySavedJourney,
  canSubmitForReview,
  combineEventDateTime,
  compareShiftLegOrder,
  displayInvoiceTitle,
  formatJobDate,
  stayOutPaidUntilOccurredAt,
  invoiceBadgeStatus,
  invoiceFillGuide,
  isFinishTaskEvent,
  isHomeBaseEvent,
  normalizeTransitLabel,
  pairSeatState,
  reportHours,
  reportMiles,
  reportVisibleEvents,
  seatIsReady,
  seatIsSent,
  seatsArePaired,
  shouldWarnCarLayoutChange,
  carLayoutChangeNotice,
  timePay,
  serializeForCompare,
  splitOccurredAt,
  type Invoice,
  type PairSeat,
} from "@rariro/domain";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Alert,
  AppState,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import { loadShiftCarContext } from "../../lib/car-layout";
import { ensureDraftInvoice } from "../../lib/ensure-draft-invoice";
import { leaveDetail } from "../../lib/nav";
import { InvoiceStatusBadge } from "../../lib/status-badge";
import { colors, ui } from "../../lib/ui";
import { supabase } from "../../lib/supabase";

type EventRow = {
  id: string;
  label: string;
  location: string | null;
  occurred_date: string;
  occurred_time: string;
  odometer: number | null;
};

type ExpenseRow = {
  id: string;
  occurred_date: string;
  occurred_time: string;
  details: string;
  location: string | null;
  amount: string;
};

function eventsKey(rows: { id: string; location: string | null; occurred_at: string | null; odometer: number | string | null }[]): string {
  return JSON.stringify(rows.map((r) => [r.id, r.location ?? "", r.occurred_at ?? "", r.odometer == null ? "" : Number(r.odometer)]));
}

function parsePoundAmount(value: string): number {
  const cleaned = value.trim().replace(/^£/, "").replace(/,/g, "");
  if (!cleaned) return 0;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

function allowPoundDraft(value: string): boolean {
  const cleaned = value.replace(/^£/, "").replace(/,/g, "");
  return cleaned === "" || /^\d*\.?\d{0,2}$/.test(cleaned);
}

type PairPartner = PairSeat & { name: string | null };

function parseJson<T>(value: unknown): T | null {
  if (value == null) return null;
  return (typeof value === "string" ? JSON.parse(value) : value) as T;
}

async function loadPairPartner(invoiceId: string): Promise<PairPartner | null> {
  const { data, error } = await supabase.rpc("invoice_pair_state", { p_invoice: invoiceId });
  if (error) return null;
  const p = parseJson<{ partner: Record<string, unknown> | null }>(data)?.partner;
  if (!p) return null;
  return {
    role: String(p.role ?? ""),
    status: p.status as PairSeat["status"],
    readyAt: (p.ready_at as string | null) ?? null,
    filesSeparately: p.files_separately === true,
    hours: p.hours != null ? Number(p.hours) : null,
    name: (p.name as string | null) ?? null,
  };
}

function roleWord(role: string): string {
  return role === TripRole.Driver ? "driver" : "passenger";
}

function partnerLine(partner: PairPartner): string {
  const who = `${partner.role === TripRole.Driver ? "Driver" : "Passenger"}${partner.name ? ` (${partner.name})` : ""}`;
  if (partner.filesSeparately) return `${who}: filing separately`;
  if (seatIsSent(partner)) return `${who}: sent for review`;
  if (seatIsReady(partner)) return `${who}: ready${partner.hours != null ? ` · ${partner.hours} hours` : ""}`;
  return `${who}: still filling in`;
}

function snapshotString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  return JSON.stringify(value);
}

async function loadStayOutPaidUntil(params: {
  includeHomeBase: boolean;
  tripId: string;
  ownerId: string;
  jobDate: string | null;
  tripLeg: number | null;
}): Promise<string | null> {
  if (params.includeHomeBase) return null;
  const { data: trip } = await supabase
    .from("trips")
    .select("shift_id, job_date, leg")
    .eq("id", params.tripId)
    .maybeSingle();
  if (!trip?.shift_id) return null;
  const { data: shiftTrips } = await supabase
    .from("trips")
    .select("id, job_date, leg")
    .eq("shift_id", trip.shift_id);
  const laterTrips = (shiftTrips ?? []).filter(
    (t) =>
      compareShiftLegOrder({ jobDate: trip.job_date, leg: trip.leg }, { jobDate: t.job_date, leg: t.leg }) < 0,
  );
  if (laterTrips.length === 0) return null;
  const { data: sibs } = await supabase
    .from("invoices")
    .select("id, trip_id, job_date, trip_leg")
    .eq("owner_id", params.ownerId)
    .in(
      "trip_id",
      laterTrips.map((t) => t.id),
    );
  const sibIds = (sibs ?? []).map((s) => s.id);
  const { data: events } = sibIds.length
    ? await supabase.from("invoice_events").select("invoice_id, label, occurred_at").in("invoice_id", sibIds)
    : { data: [] as { invoice_id: string; label: string; occurred_at: string | null }[] };
  const tripById = Object.fromEntries(laterTrips.map((t) => [t.id, t]));
  return stayOutPaidUntilOccurredAt({
    includeHomeBase: false,
    jobDate: params.jobDate ?? trip.job_date,
    tripLeg: params.tripLeg ?? trip.leg,
    laterReports: (sibs ?? []).map((s) => {
      const next = s.trip_id ? tripById[s.trip_id] : undefined;
      return {
        jobDate: s.job_date ?? next?.job_date ?? null,
        tripLeg: s.trip_leg ?? next?.leg ?? null,
        events: (events ?? []).filter((e) => e.invoice_id === s.id),
      };
    }),
  });
}

export default function InvoiceScreen() {
  const { assignmentId } = useLocalSearchParams<{ assignmentId: string }>();
  const [invoiceId, setInvoiceId] = useState<string | null>(null);
  const [ownerRole, setOwnerRole] = useState<string>(TripRole.Driver);
  const [status, setStatus] = useState<string>(InvoiceStatus.Draft);
  const [noExpenses, setNoExpenses] = useState(false);
  const [events, setEvents] = useState<EventRow[]>([]);
  const [expenses, setExpenses] = useState<ExpenseRow[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [messageOk, setMessageOk] = useState(true);
  const [header, setHeader] = useState("Transit report");
  const [jobDate, setJobDate] = useState<string | null>(null);
  const [title, setTitle] = useState("");
  const [assignmentStatus, setAssignmentStatus] = useState<string | null>(null);
  const [linkedAssignmentId, setLinkedAssignmentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [hourlyRate, setHourlyRate] = useState<number | null>(null);
  const [includeHomeBase, setIncludeHomeBase] = useState(true);
  const [firstMovement, setFirstMovement] = useState(true);
  const [fillGuide, setFillGuide] = useState({ kicker: "", body: "" });
  const [tripId, setTripId] = useState<string | null>(null);
  const includeHomeBaseRef = useRef(true);
  const firstMovementRef = useRef(true);
  const carIdRef = useRef<string | null>(null);
  const tripLegRef = useRef(1);
  const shapeReady = useRef(false);
  const shapePromptOpen = useRef(false);
  const loadedEventsKey = useRef<string | null>(null);
  const [savedDraft, setSavedDraft] = useState(false);
  const [paidUntilOccurredAt, setPaidUntilOccurredAt] = useState<string | null>(null);
  const [driverCopyable, setDriverCopyable] = useState(false);
  const [driverReady, setDriverReady] = useState(false);
  const [readyAt, setReadyAt] = useState<string | null>(null);
  const [filesSeparately, setFilesSeparately] = useState(false);
  const [partner, setPartner] = useState<PairPartner | null>(null);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    const id = Array.isArray(assignmentId) ? assignmentId[0] : assignmentId;
    if (!session.session || !id) {
      router.replace("/");
      return;
    }
    const uid = session.session.user.id;
    setSavedDraft(false);
    setLinkedAssignmentId(id);
    const { data: asgRow } = await supabase.from("assignments").select("status").eq("id", id).eq("user_id", uid).maybeSingle();
    if (asgRow?.status) setAssignmentStatus(asgRow.status);

    const invoiceSelect =
      "id, assignment_id, trip_id, status, owner_role, no_expenses, trip_reference, owner_name, counterpart_name, job_date, title, route, trip_leg, hourly_rate, ready_at, files_separately";
    const { data: byAssignment, error: byAsgError } = await supabase
      .from("invoices")
      .select(invoiceSelect)
      .eq("assignment_id", id)
      .eq("owner_id", uid)
      .maybeSingle();
    const { data: byId, error: byIdError } = byAssignment
      ? { data: byAssignment, error: null }
      : await supabase.from("invoices").select(invoiceSelect).eq("id", id).eq("owner_id", uid).maybeSingle();
    let invoice = byAssignment ?? byId ?? null;
    if (!invoice && asgRow && ["live", "completed", "forfeited"].includes(asgRow.status)) {
      const created = await ensureDraftInvoice(id, uid);
      if ("error" in created) {
        setMessageOk(false);
        setMessage(created.error);
        return;
      }
      const { data: createdRow } = await supabase.from("invoices").select(invoiceSelect).eq("id", created.invoiceId).maybeSingle();
      invoice = createdRow;
    }
    if (!invoice) {
      setMessageOk(false);
      setMessage(
        byAsgError?.message ||
          byIdError?.message ||
          (asgRow?.status === "pending_accept" || asgRow?.status === "accepted"
            ? "Start the trip before opening the report."
            : "Could not load this report."),
      );
      return;
    }
    setInvoiceId(invoice.id);
    setLinkedAssignmentId(invoice.assignment_id);
    setStatus(invoice.status);
    setOwnerRole(invoice.owner_role);
    setReadyAt(invoice.ready_at ?? null);
    setFilesSeparately(invoice.files_separately === true);
    setPartner(invoice.assignment_id ? await loadPairPartner(invoice.id) : null);
    if (invoice.owner_role === TripRole.Passenger && invoice.assignment_id) {
      const { data: copyState, error: copyStateError } = await supabase.rpc("driver_journey_copy_state", {
        p_from_invoice: invoice.id,
      });
      const parsed = copyStateError ? null : parseJson<{ copyable?: boolean; driver_ready?: boolean }>(copyState);
      setDriverCopyable(parsed ? parsed.copyable === true : true);
      setDriverReady(parsed?.driver_ready === true);
    } else {
      setDriverCopyable(false);
      setDriverReady(false);
    }
    setNoExpenses(invoice.no_expenses);
    const { data: liveProfile } = await supabase.from("profiles").select("full_name").eq("id", uid).maybeSingle();
    setHeader(
      [liveProfile?.full_name?.trim() || invoice.owner_name, invoice.trip_reference].filter(Boolean).join(" · "),
    );
    setJobDate(invoice.job_date);
    setHourlyRate(invoice.hourly_rate != null ? Number(invoice.hourly_rate) : null);
    setTitle(
      displayInvoiceTitle(invoice.title, {
        jobDate: invoice.job_date,
        leg: invoice.trip_leg,
        reference: invoice.trip_reference,
        route: invoice.route,
      }),
    );
    if (invoice.assignment_id) {
      const { data: asg } = await supabase
        .from("assignments")
        .select("status, car_id")
        .eq("id", invoice.assignment_id)
        .maybeSingle();
      setAssignmentStatus(asg?.status ?? null);
      carIdRef.current = asg?.car_id ?? null;
    } else {
      setAssignmentStatus(null);
      carIdRef.current = null;
    }
    if (invoice.trip_id && carIdRef.current) {
      const ctx = await loadShiftCarContext(invoice.trip_id, carIdRef.current, uid);
      tripLegRef.current = ctx.leg;
      includeHomeBaseRef.current = ctx.includeHomeBase;
      firstMovementRef.current = ctx.firstMovement;
      shapeReady.current = true;
      setFirstMovement(ctx.firstMovement);
      setIncludeHomeBase(ctx.includeHomeBase);
      setFillGuide(
        invoiceFillGuide({
          includeHomeBase: ctx.includeHomeBase,
          firstMovement: ctx.firstMovement,
          leg: ctx.leg,
          lastLeg: ctx.lastLeg,
          nextReference: ctx.nextReference,
          nextRoute: ctx.nextRoute,
        }),
      );
      if (invoice.assignment_id) {
        await ensureDraftInvoice(invoice.assignment_id, uid);
      }
      setTripId(invoice.trip_id);
      setPaidUntilOccurredAt(
        await loadStayOutPaidUntil({
          includeHomeBase: ctx.includeHomeBase,
          tripId: invoice.trip_id,
          ownerId: uid,
          jobDate: invoice.job_date,
          tripLeg: invoice.trip_leg ?? ctx.leg,
        }),
      );
    } else {
      tripLegRef.current = invoice.trip_leg ?? 1;
      includeHomeBaseRef.current = true;
      shapeReady.current = false;
      setFirstMovement(true);
      setIncludeHomeBase(true);
      setFillGuide(
        invoiceFillGuide({
          includeHomeBase: true,
          leg: invoice.trip_leg,
          lastLeg: invoice.trip_leg,
        }),
      );
      setTripId(null);
      setPaidUntilOccurredAt(null);
    }
    const { data: ev } = await supabase
      .from("invoice_events")
      .select("id, label, location, occurred_at, odometer")
      .eq("invoice_id", invoice.id)
      .order("sort_order");
    loadedEventsKey.current = eventsKey(ev ?? []);
    setEvents(
      (ev ?? []).map((row) => {
        const stamp = splitOccurredAt(row.occurred_at, invoice.job_date);
        return {
          ...row,
          occurred_date: stamp.date,
          occurred_time: stamp.time,
        };
      }),
    );
    const { data: ex } = await supabase
      .from("expenses")
      .select("id, occurred_at, details, location, amount")
      .eq("invoice_id", invoice.id)
      .order("created_at");
    setExpenses(
      (ex ?? []).map((row) => {
        const stamp = splitOccurredAt(row.occurred_at, invoice.job_date);
        return {
          id: row.id,
          occurred_date: stamp.date,
          occurred_time: stamp.time,
          details: row.details,
          location: row.location,
          amount: row.amount == null || row.amount === "" ? "" : Number(row.amount).toFixed(2),
        };
      }),
    );
  }, [assignmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  function patchEvent(id: string, patch: Partial<EventRow>) {
    setSavedDraft(false);
    setEvents((list) => list.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }

  async function savedEventsKey(): Promise<string | null> {
    if (!invoiceId) return null;
    const { data } = await supabase
      .from("invoice_events")
      .select("id, location, occurred_at, odometer")
      .eq("invoice_id", invoiceId)
      .order("sort_order");
    return data ? eventsKey(data) : null;
  }

  async function persistEvents() {
    const current = await savedEventsKey();
    if (current != null && loadedEventsKey.current != null && current !== loadedEventsKey.current) {
      await load();
      return "Your crewmate copied a journey onto this report while it was open. It has been reloaded — check the times, then save again.";
    }
    for (const row of events) {
      const stamp = combineEventDateTime(row.occurred_date, row.occurred_time, jobDate);
      if (!stamp.ok) return stamp.reason;
      const { data, error } = await supabase
        .from("invoice_events")
        .update({
          location: row.location,
          occurred_at: stamp.iso,
          odometer: row.odometer,
        })
        .eq("id", row.id)
        .select("id")
        .maybeSingle();
      if (error) return error.message;
      if (!data?.id) return "Could not save a journey row. Save draft again, then copy.";
    }
    loadedEventsKey.current = await savedEventsKey();
    return null;
  }

  async function persistExpenses() {
    if (!invoiceId) return "Missing invoice.";
    const { data: dbRows } = await supabase.from("expenses").select("id").eq("invoice_id", invoiceId);
    const keep = new Set(expenses.filter((e) => !e.id.startsWith("tmp-")).map((e) => e.id));
    const toDelete = (dbRows ?? []).filter((r) => !keep.has(r.id)).map((r) => r.id);
    if (toDelete.length) {
      const { error } = await supabase.from("expenses").delete().in("id", toDelete);
      if (error) return error.message;
    }
    const next: ExpenseRow[] = [];
    const savedIds = new Map<string, string>();
    const fail = (message: string) => {
      if (savedIds.size) {
        setExpenses((list) => list.map((e) => (savedIds.has(e.id) ? { ...e, id: savedIds.get(e.id)! } : e)));
      }
      return message;
    };
    for (const row of expenses) {
      if (!row.details.trim() && !parsePoundAmount(row.amount)) continue;
      const stamp = combineEventDateTime(row.occurred_date, row.occurred_time, jobDate);
      if (!stamp.ok) return fail(stamp.reason);
      const payload = {
        details: row.details.trim() || "Expense",
        location: row.location,
        amount: parsePoundAmount(row.amount),
        occurred_at: stamp.iso,
      };
      if (row.id.startsWith("tmp-")) {
        const { data, error } = await supabase
          .from("expenses")
          .insert({ invoice_id: invoiceId, ...payload })
          .select("id")
          .single();
        if (error || !data) return fail(error?.message ?? "Could not save an expense.");
        savedIds.set(row.id, data.id);
        next.push({ ...row, id: data.id });
      } else {
        const { error } = await supabase.from("expenses").update(payload).eq("id", row.id);
        if (error) return fail(error.message);
        next.push(row);
      }
    }
    setExpenses(next);
    return null;
  }

  async function persistAll() {
    const eventError = await persistEvents();
    if (eventError) return eventError;
    return persistExpenses();
  }

  const persistAllRef = useRef(persistAll);
  persistAllRef.current = persistAll;
  const loadRef = useRef(load);
  loadRef.current = load;

  useEffect(() => {
    if (!tripId || readyAt) return;
    if (status !== InvoiceStatus.Draft && status !== InvoiceStatus.Returned) return;
    const asg = Array.isArray(assignmentId) ? assignmentId[0] : assignmentId;

    async function checkShiftShape() {
      if (!shapeReady.current || shapePromptOpen.current || !tripId || !carIdRef.current) return;
      const { data: session } = await supabase.auth.getSession();
      const uid = session.session?.user.id;
      if (!uid) return;
      const ctx = await loadShiftCarContext(tripId, carIdRef.current, uid);
      const { data: eventRows } = invoiceId
        ? await supabase.from("invoice_events").select("label").eq("invoice_id", invoiceId)
        : { data: [] as { label: string }[] };
      const labels = (eventRows ?? []).map((e) => e.label);
      const { data: crew } = await supabase.from("assignments").select("status").eq("trip_id", tripId);
      const crewHadStartedOrAccepted = (crew ?? []).some(
        (a) => a.status === "accepted" || a.status === "live" || a.status === "completed",
      );
      const shouldWarn = shouldWarnCarLayoutChange({
        includeHomeBase: ctx.includeHomeBase,
        firstMovement: ctx.firstMovement,
        hasFinishTask: labels.some(isFinishTaskEvent),
        hasHomeBaseRows: labels.some(isHomeBaseEvent),
        hasOnWay: labels.some((l) => l === "UK team on way to location"),
        hasStartAtPuP: labels.some((l) => normalizeTransitLabel(l) === "UK team start task at PUP"),
        crewHadStartedOrAccepted,
      });
      if (!shouldWarn) return;
      shapePromptOpen.current = true;
      Alert.alert(
        "This car’s report changed",
        carLayoutChangeNotice({
          includeHomeBase: ctx.includeHomeBase,
          firstMovement: ctx.firstMovement,
          nextReference: ctx.nextReference,
        }),
        [
          {
            text: "Update this report",
            onPress: () => {
              void (async () => {
                let retryLater = false;
                try {
                  const saveError = await persistAllRef.current();
                  if (saveError) {
                    retryLater = true;
                    setMessageOk(false);
                    setMessage(`${saveError} Fix this — the report layout will update shortly after.`);
                    return;
                  }
                  const { data: session } = await supabase.auth.getSession();
                  if (asg && session?.session) await ensureDraftInvoice(asg, session.session.user.id);
                  includeHomeBaseRef.current = ctx.includeHomeBase;
                  firstMovementRef.current = ctx.firstMovement;
                  await loadRef.current();
                } catch {
                  retryLater = true;
                } finally {
                  if (retryLater) setTimeout(() => (shapePromptOpen.current = false), 30_000);
                  else shapePromptOpen.current = false;
                }
              })();
            },
          },
        ],
      );
    }

    void checkShiftShape();
    const timer = setInterval(() => void checkShiftShape(), 8000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void checkShiftShape();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [tripId, status, assignmentId, invoiceId, readyAt]);

  const refreshPair = useCallback(async () => {
    if (!invoiceId) return;
    const { data: mine } = await supabase
      .from("invoices")
      .select("status, ready_at, files_separately")
      .eq("id", invoiceId)
      .maybeSingle();
    if (!mine) return;
    setStatus(mine.status);
    setReadyAt(mine.ready_at ?? null);
    setFilesSeparately(mine.files_separately === true);
    setPartner(linkedAssignmentId ? await loadPairPartner(invoiceId) : null);
  }, [invoiceId, linkedAssignmentId]);

  useEffect(() => {
    if (!invoiceId || !linkedAssignmentId) return;
    if (status !== InvoiceStatus.Draft && status !== InvoiceStatus.Returned) return;
    const timer = setInterval(() => void refreshPair(), 8000);
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void refreshPair();
    });
    return () => {
      clearInterval(timer);
      sub.remove();
    };
  }, [invoiceId, linkedAssignmentId, status, refreshPair]);

  async function saveDraft() {
    if (!invoiceId) return;
    setBusy(true);
    setMessage(null);
    const persistError = await persistAll();
    if (persistError) {
      setMessageOk(false);
      setBusy(false);
      setMessage(persistError);
      return;
    }
    const { error } = await supabase
      .from("invoices")
      .update({ no_expenses: noExpenses, title: title.trim() })
      .eq("id", invoiceId)
      .select("id")
      .maybeSingle();
    setBusy(false);
    setMessageOk(!error);
    if (error) {
      setMessage(error.message);
      return;
    }
    setSavedDraft(true);
    setMessage(
      ownerRole === TripRole.Passenger && driverCopyable
        ? "Draft saved. You can copy this journey onto the driver’s report."
        : "Draft saved.",
    );
  }

  async function saveToDriver() {
    if (!invoiceId) return;
    const gate = canOfferCopySavedJourney(savedDraft, { driverCopyable, driverReady });
    if (!gate.ok) {
      setMessageOk(false);
      setMessage(gate.reason);
      return;
    }
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc("copy_journey_to_partner_draft", { p_from_invoice: invoiceId });
    setBusy(false);
    setMessageOk(!error);
    setMessage(
      error?.message ??
        "Saved journey copied onto the driver’s draft in one go. Expenses were not copied.",
    );
  }

  function confirmSubmit() {
    const waits = readyCheck.ok && !readyCheck.sendNow;
    const partnerWord = partner ? roleWord(partner.role) : "crewmate";
    Alert.alert(
      "Check this report",
      waits
        ? `Check the journey details and the invoice title.\n\nYour report locks and goes to admin together with the ${partnerWord}’s once they are ready too. You can retract until then.\n\nTitle:\n${title.trim()}`
        : `Check the journey details and the invoice title before sending to admin.\n\nTitle:\n${title.trim()}`,
      [
        { text: "Go back" },
        { text: waits ? "Ready" : "Send for review", onPress: () => void submit() },
      ],
    );
  }

  async function retractReady() {
    if (!invoiceId) return;
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc("retract_invoice_ready", { p_invoice: invoiceId });
    setBusy(false);
    setMessageOk(!error);
    if (error) {
      setMessage(error.message);
      return;
    }
    await refreshPair();
    setMessage("Retracted. You can edit your report again, then press Ready.");
  }

  async function changeFilesSeparately(next: boolean) {
    if (!invoiceId) return;
    setBusy(true);
    setMessage(null);
    const persistError = next ? await persistAll() : null;
    if (persistError) {
      setBusy(false);
      setMessageOk(false);
      setMessage(persistError);
      return;
    }
    const { error } = await supabase.rpc("set_invoice_files_separately", { p_invoice: invoiceId, p_separately: next });
    setBusy(false);
    setMessageOk(!error);
    if (error) {
      setMessage(error.message);
      return;
    }
    await refreshPair();
    setMessage(
      next
        ? "You are filing separately. Your report goes to admin on its own and prints as its own PDF."
        : "You are filing with your crewmate again. Both reports go to admin together.",
    );
  }

  async function submit() {
    setMessage(null);
    const { data: session } = await supabase.auth.getSession();
    if (!session.session || !invoiceId) return;
    setBusy(true);
    const persistError = await persistAll();
    if (persistError) {
      setBusy(false);
      setMessageOk(false);
      setMessage(persistError);
      return;
    }
    const { data: invoice } = await supabase
      .from("invoices")
      .select(
        "id, origin, status, owner_id, owner_role, counterpart_id, assignment_id, no_expenses, trip_reference, route, job_date, title, last_submitted_snapshot",
      )
      .eq("id", invoiceId)
      .single();
    if (!invoice) {
      setBusy(false);
      setMessageOk(false);
      setMessage("Could not load this report. Check your signal and try again.");
      return;
    }
    const mapped: Invoice = {
      id: invoice.id,
      origin: invoice.origin as Invoice["origin"],
      status: invoice.status as Invoice["status"],
      tripId: null,
      assignmentId: invoice.assignment_id ?? linkedAssignmentId,
      ownerId: invoice.owner_id,
      ownerRole: invoice.owner_role,
      carPosition: null,
      tripLeg: null,
      counterpartId: invoice.counterpart_id,
      counterpartName: null,
      ownerName: "",
      tripReference: invoice.trip_reference,
      route: invoice.route,
      jobDate: invoice.job_date,
      title: title.trim(),
      noExpenses,
      expenses: expenses.map((e) => {
        const stamp = combineEventDateTime(e.occurred_date, e.occurred_time, jobDate);
        return {
          id: e.id,
          occurredAt: stamp.ok ? stamp.iso : null,
          details: e.details,
          location: e.location,
          amount: parsePoundAmount(e.amount),
        };
      }),
      events: events.map((e) => {
        const stamp = combineEventDateTime(e.occurred_date, e.occurred_time, jobDate);
        return {
          id: e.id,
          label: e.label,
          location: e.location,
          occurredAt: stamp.ok ? stamp.iso : null,
          odometer: e.odometer,
        };
      }),
      lastSubmittedSnapshot: snapshotString(invoice.last_submitted_snapshot),
      returnReason: null,
      exportKind: null,
      exportedAt: null,
      hourlyRate,
    };
    const check = canSubmitForReview(
      { id: session.session.user.id, accountRole: AccountRole.Field },
      mapped,
      { includeHomeBase, firstMovement },
    );
    if (!check.ok) {
      setBusy(false);
      setMessageOk(false);
      setMessage(check.reason);
      return;
    }
    const latestPartner = linkedAssignmentId ? await loadPairPartner(invoiceId) : null;
    setPartner(latestPartner);
    const pairCheck = canMarkReady({ ...mySeat, status: invoice.status as PairSeat["status"] }, latestPartner);
    if (!pairCheck.ok) {
      setBusy(false);
      setMessageOk(false);
      setMessage(pairCheck.reason);
      return;
    }
    const { data: rateRow } = await supabase.from("profiles").select("hourly_rate").eq("id", session.session.user.id).maybeSingle();
    const rate = rateRow?.hourly_rate != null ? Number(rateRow.hourly_rate) : hourlyRate;
    mapped.hourlyRate = rate;
    const snapshot = JSON.parse(serializeForCompare(mapped)) as Record<string, unknown>;
    const { error: saveError } = await supabase
      .from("invoices")
      .update({ no_expenses: noExpenses, title: title.trim() })
      .eq("id", invoiceId);
    if (saveError) {
      setBusy(false);
      setMessageOk(false);
      setMessage(saveError.message);
      return;
    }
    const { data: result, error } = await supabase.rpc("mark_invoice_ready", {
      p_invoice: invoiceId,
      p_hours: hours,
      p_snapshot: snapshot,
    });
    setBusy(false);
    if (error) {
      setMessageOk(false);
      setMessage(error.message);
      return;
    }
    await refreshPair();
    setMessageOk(true);
    if (parseJson<{ state?: string }>(result)?.state === "waiting") {
      setMessage(
        `You are ready. Your report is locked and goes to admin when the ${latestPartner ? roleWord(latestPartner.role) : "crewmate"} is ready too. Retract if you need to change something.`,
      );
      return;
    }
    setMessage(
      linkedAssignmentId
        ? "Sent for review. It is now on the admin Invoices page. When you are finished on site, Complete trip from Your trips."
        : "Sent for review. It is now on the admin Invoices page.",
    );
  }

  const unsent = status === InvoiceStatus.Draft || status === InvoiceStatus.Returned;
  const editable = unsent && !readyAt;
  const isPassenger = ownerRole === TripRole.Passenger;
  const timing = {
    events: events.map((e) => {
      const stamp = combineEventDateTime(e.occurred_date, e.occurred_time, jobDate);
      return { ...e, occurredAt: stamp.ok ? stamp.iso : null };
    }),
    includeHomeBase,
    firstMovement,
    paidUntilOccurredAt,
  };
  const visibleEvents = reportVisibleEvents(timing);
  const hours = reportHours(timing);
  const miles = reportMiles(timing);
  const pay = timePay(hours, hourlyRate);
  const mySeat: PairSeat = {
    role: ownerRole,
    status: status as PairSeat["status"],
    readyAt,
    filesSeparately,
    hours,
  };
  const readyCheck = canMarkReady(mySeat, partner);
  const seatState = pairSeatState(mySeat, partner);
  const paired = seatsArePaired(mySeat, partner);
  const partnerWord = partner ? roleWord(partner.role) : "crewmate";

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
    <ScrollView style={ui.wrap} contentContainerStyle={{ paddingBottom: 40 }} keyboardShouldPersistTaps="handled" automaticallyAdjustKeyboardInsets>
      <Text style={ui.kicker}>{formatJobDate(jobDate)}</Text>
      <Text style={[ui.cardTitle, { marginTop: 8 }]}>{header}</Text>
      {fillGuide.kicker ? <Text style={ui.kicker}>{fillGuide.kicker}</Text> : null}
      <Text style={ui.sub}>
        {fillGuide.body || "This is your transit report. Fill times and places, then send it for review."} Date is
        DD:MM:YY. Time is HH:MM.
      </Text>
      <View style={{ marginBottom: 12 }}>
        <InvoiceStatusBadge status={invoiceBadgeStatus(status, readyAt)} />
      </View>
      <Text style={ui.fieldLabel}>Invoice title</Text>
      <TextInput
        style={ui.input}
        placeholder="Date · Leg · reference"
        placeholderTextColor={colors.muted}
        editable={editable}
        value={title}
        onChangeText={(value) => {
          setSavedDraft(false);
          setTitle(value);
        }}
      />
      {visibleEvents.map((row) => (
        <View key={row.id} style={ui.card}>
          <Text style={[ui.cardTitle, { marginTop: 0, marginBottom: 8 }]}>{row.label}</Text>
          <Text style={ui.fieldLabel}>Location</Text>
          <TextInput
            style={ui.input}
            placeholder="Location"
            placeholderTextColor={colors.muted}
            editable={editable}
            value={row.location ?? ""}
            onChangeText={(location) => patchEvent(row.id, { location })}
          />
          <View style={styles.stampRow}>
            <View style={styles.stampField}>
              <Text style={ui.fieldLabel}>Date (DD:MM:YY)</Text>
              <TextInput
                style={ui.input}
                placeholder="DD:MM:YY"
                placeholderTextColor={colors.muted}
                editable={editable}
                value={row.occurred_date}
                onChangeText={(occurred_date) => patchEvent(row.id, { occurred_date })}
              />
            </View>
            <View style={styles.stampField}>
              <Text style={ui.fieldLabel}>Time (HH:MM)</Text>
              <TextInput
                style={ui.input}
                placeholder="HH:MM"
                placeholderTextColor={colors.muted}
                editable={editable}
                value={row.occurred_time}
                onChangeText={(occurred_time) => patchEvent(row.id, { occurred_time })}
              />
            </View>
          </View>
          <Text style={ui.fieldLabel}>Odometer</Text>
          <TextInput
            style={ui.input}
            placeholder="Odometer"
            placeholderTextColor={colors.muted}
            editable={editable}
            keyboardType="numeric"
            value={row.odometer != null ? String(row.odometer) : ""}
            onChangeText={(v) => {
              const digits = v.replace(/[^\d]/g, "");
              patchEvent(row.id, { odometer: digits ? Number(digits) : null });
            }}
          />
        </View>
      ))}
      {hours != null || miles != null || hourlyRate != null ? (
        <Text style={ui.sub}>
          {[
            hours != null ? `Hours ${hours}` : null,
            miles != null ? `Miles ${miles}` : null,
            hourlyRate != null ? `Rate £${hourlyRate.toFixed(2)}/hr` : "No hourly rate on file",
            pay != null ? `Time pay £${pay.toFixed(2)}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </Text>
      ) : null}
      {!includeHomeBase && paidUntilOccurredAt ? (
        <Text style={ui.sub}>Includes time until next start at PUP.</Text>
      ) : null}
      <View style={styles.row}>
        <Text style={ui.sub}>No expenses</Text>
        <Switch
          value={noExpenses}
          disabled={!editable}
          onValueChange={(value) => {
            setNoExpenses(value);
            if (value) setExpenses([]);
          }}
        />
      </View>
      {!noExpenses ? (
        <>
          <Text style={ui.fieldLabel}>Your expenses (not shared with your crewmate)</Text>
          {expenses.map((row) => (
            <View key={row.id} style={ui.card}>
              <TextInput
                style={ui.input}
                placeholder="What it was"
                placeholderTextColor={colors.muted}
                editable={editable}
                value={row.details}
                onChangeText={(details) =>
                  setExpenses((list) => list.map((e) => (e.id === row.id ? { ...e, details } : e)))
                }
              />
              <TextInput
                style={ui.input}
                placeholder="Location"
                placeholderTextColor={colors.muted}
                editable={editable}
                value={row.location ?? ""}
                onChangeText={(location) =>
                  setExpenses((list) => list.map((e) => (e.id === row.id ? { ...e, location } : e)))
                }
              />
              <View style={styles.stampRow}>
                <View style={styles.stampField}>
                  <Text style={ui.fieldLabel}>Date (DD:MM:YY)</Text>
                  <TextInput
                    style={ui.input}
                    placeholder="DD:MM:YY"
                    placeholderTextColor={colors.muted}
                    editable={editable}
                    value={row.occurred_date}
                    onChangeText={(occurred_date) =>
                      setExpenses((list) => list.map((e) => (e.id === row.id ? { ...e, occurred_date } : e)))
                    }
                  />
                </View>
                <View style={styles.stampField}>
                  <Text style={ui.fieldLabel}>Time (HH:MM)</Text>
                  <TextInput
                    style={ui.input}
                    placeholder="HH:MM"
                    placeholderTextColor={colors.muted}
                    editable={editable}
                    value={row.occurred_time}
                    onChangeText={(occurred_time) =>
                      setExpenses((list) => list.map((e) => (e.id === row.id ? { ...e, occurred_time } : e)))
                    }
                  />
                </View>
              </View>
              <View style={styles.amountRow}>
                <Text style={styles.pound}>£</Text>
                <TextInput
                  style={[ui.input, styles.amountInput]}
                  placeholder="0.00"
                  placeholderTextColor={colors.muted}
                  editable={editable}
                  keyboardType="decimal-pad"
                  inputMode="decimal"
                  value={row.amount}
                  onChangeText={(v) => {
                    if (!allowPoundDraft(v)) return;
                    const next = v.replace(/^£/, "").replace(/,/g, "");
                    setExpenses((list) => list.map((e) => (e.id === row.id ? { ...e, amount: next } : e)));
                  }}
                />
              </View>
              {editable ? (
                <Pressable
                  onPress={() => setExpenses((list) => list.filter((e) => e.id !== row.id))}
                >
                  <Text style={ui.linkText}>Remove</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
          {editable ? (
            <Pressable
              style={ui.secondary}
              onPress={() => {
                const stamp = splitOccurredAt(null, jobDate);
                setExpenses((list) => [
                  ...list,
                  { id: `tmp-${Date.now()}`, occurred_date: stamp.date, occurred_time: "", details: "", location: null, amount: "" },
                ]);
              }}
            >
              <Text style={ui.secondaryText}>Add expense</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
      {message ? <Text style={messageOk ? ui.msg : ui.error}>{message}</Text> : null}
      {editable ? (
        <>
          <Pressable style={ui.secondary} onPress={saveDraft} disabled={busy}>
            <Text style={ui.secondaryText}>{busy ? "Saving…" : "Save draft"}</Text>
          </Pressable>
          {isPassenger && linkedAssignmentId ? (
            <>
              <Pressable
                style={[ui.secondary, !driverCopyable || !savedDraft || busy ? ui.buttonMuted : null]}
                onPress={saveToDriver}
                disabled={!driverCopyable || !savedDraft || busy}
              >
                <Text style={ui.secondaryText}>
                  {driverCopyable && !savedDraft
                    ? "Save your draft to copy to the driver"
                    : "Copy saved times to the driver’s report"}
                </Text>
              </Pressable>
              {driverReady ? (
                <Text style={ui.sub}>The driver has marked their report ready. Copy opens again if they retract.</Text>
              ) : !driverCopyable ? (
                <Text style={ui.sub}>The driver has already sent their report. Copy cannot change it.</Text>
              ) : !savedDraft ? (
                <Text style={ui.sub}>
                  Save this report first. Copy then fills the driver’s matching journey in one press, including PUP.
                </Text>
              ) : null}
            </>
          ) : null}
          {!readyCheck.ok ? <Text style={ui.error}>{readyCheck.reason}</Text> : null}
          <Pressable style={ui.button} onPress={confirmSubmit} disabled={busy}>
            <Text style={ui.buttonText}>
              {seatState === "partner_ready"
                ? "Ready — send both reports"
                : readyCheck.ok && !readyCheck.sendNow
                  ? "Ready"
                  : "Send for review"}
            </Text>
          </Pressable>
        </>
      ) : null}
      {unsent && readyAt ? (
        <View style={ui.card}>
          <Text style={[ui.cardTitle, { marginTop: 0 }]}>You are ready</Text>
          <Text style={ui.sub}>
            Your report is locked. It goes to admin with the {partnerWord}’s report as soon as they press Ready.
            Retract if you need to change times or add an expense.
          </Text>
          <Pressable style={ui.secondary} onPress={() => void retractReady()} disabled={busy}>
            <Text style={ui.secondaryText}>{busy ? "Working…" : "Retract"}</Text>
          </Pressable>
        </View>
      ) : null}
      {unsent && (partner || filesSeparately) ? (
        <View style={ui.card}>
          {partner ? <Text style={ui.sub}>{partnerLine(partner)}</Text> : null}
          {paired && seatState === "partner_ready" ? (
            <Text style={ui.sub}>Press Ready to send both reports to admin together.</Text>
          ) : null}
          <View style={styles.row}>
            <Text style={ui.sub}>File separately</Text>
            <Switch
              value={filesSeparately}
              disabled={busy || readyAt != null}
              onValueChange={(value) => void changeFilesSeparately(value)}
            />
          </View>
          <Text style={ui.sub}>
            {filesSeparately
              ? "Your report goes to admin on its own and prints as its own PDF."
              : `Only use this if your hours differ from the ${partnerWord}’s. Your report then goes to admin on its own.`}
          </Text>
        </View>
      ) : null}
      {assignmentStatus === "completed" && status === InvoiceStatus.Returned ? (
        <Text style={ui.sub}>This job is complete. Finish the returned report here, then resubmit.</Text>
      ) : null}
      <Pressable style={ui.navItem} hitSlop={8} onPress={() => leaveDetail()}>
        <Text style={ui.navItemText}>Back</Text>
      </Pressable>
    </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  stampRow: { flexDirection: "row", gap: 10 },
  stampField: { flex: 1 },
  amountRow: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  pound: { color: colors.text, fontSize: 18, fontWeight: "600", marginRight: 8 },
  amountInput: { flex: 1, marginBottom: 0 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginVertical: 12 },
});
