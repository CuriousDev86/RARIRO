import {
  AccountRole,
  InvoiceStatus,
  TripRole,
  canSubmitForReview,
  combineEventDateTime,
  displayInvoiceTitle,
  formatJobDate,
  hoursFromEvents,
  invoiceFillGuide,
  isFinishTaskEvent,
  isFirstMovementOnlyEvent,
  isHomeBaseEvent,
  milesFromEvents,
  shouldWarnLastLegBecameOvernight,
  shiftShapeChangeNotice,
  timePay,
  serializeForCompare,
  splitOccurredAt,
  type Invoice,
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

function snapshotString(value: unknown): string | null {
  if (value == null) return null;
  if (typeof value === "string") return value;
  return JSON.stringify(value);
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
  const tripLegRef = useRef(1);
  const shapeReady = useRef(false);
  const shapePromptOpen = useRef(false);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    const id = Array.isArray(assignmentId) ? assignmentId[0] : assignmentId;
    if (!session.session || !id) {
      router.replace("/");
      return;
    }
    const uid = session.session.user.id;
    setLinkedAssignmentId(id);
    const { data: asgRow } = await supabase.from("assignments").select("status").eq("id", id).eq("user_id", uid).maybeSingle();
    if (asgRow?.status) setAssignmentStatus(asgRow.status);

    const invoiceSelect =
      "id, assignment_id, trip_id, status, owner_role, no_expenses, trip_reference, owner_name, counterpart_name, job_date, title, route, trip_leg, hourly_rate";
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
    setNoExpenses(invoice.no_expenses);
    setHeader(`${invoice.owner_name} · ${invoice.trip_reference ?? ""}`);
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
        .select("status")
        .eq("id", invoice.assignment_id)
        .maybeSingle();
      setAssignmentStatus(asg?.status ?? null);
    } else {
      setAssignmentStatus(null);
    }
    if (invoice.trip_id) {
      const { data: thisTrip } = await supabase
        .from("trips")
        .select("id, shift_id, leg, reference, route")
        .eq("id", invoice.trip_id)
        .maybeSingle();
      const { data: siblings } = thisTrip?.shift_id
        ? await supabase.from("trips").select("leg, reference, route").eq("shift_id", thisTrip.shift_id)
        : { data: thisTrip ? [thisTrip] : [] };
      const legs = (siblings ?? []).map((t) => t.leg);
      const lastLeg = legs.length ? Math.max(...legs) : (thisTrip?.leg ?? invoice.trip_leg ?? 1);
      const home = thisTrip ? thisTrip.leg >= lastLeg : true;
      const next = (siblings ?? []).find((t) => t.leg === (thisTrip?.leg ?? 0) + 1);
      tripLegRef.current = thisTrip?.leg ?? invoice.trip_leg ?? 1;
      includeHomeBaseRef.current = home;
      shapeReady.current = true;
      setFirstMovement((thisTrip?.leg ?? invoice.trip_leg ?? 1) <= 1);
      setIncludeHomeBase(home);
      setFillGuide(
        invoiceFillGuide({
          includeHomeBase: home,
          leg: thisTrip?.leg ?? invoice.trip_leg,
          lastLeg,
          nextReference: next?.reference ?? null,
          nextRoute: next?.route ?? null,
        }),
      );
      const { data: crewRows } = await supabase.from("assignments").select("status").eq("trip_id", invoice.trip_id);
      const { data: existingEvents } = await supabase.from("invoice_events").select("label").eq("invoice_id", invoice.id);
      const labels = (existingEvents ?? []).map((e) => e.label);
      const warn = shouldWarnLastLegBecameOvernight({
        tripLeg: thisTrip?.leg ?? invoice.trip_leg ?? 1,
        isLast: home,
        hasFinishTask: labels.some(isFinishTaskEvent),
        hasHomeBaseRows: labels.some(isHomeBaseEvent),
        crewHadStartedOrAccepted: (crewRows ?? []).some(
          (a) => a.status === "accepted" || a.status === "live" || a.status === "completed",
        ),
      });
      if (!warn && invoice.assignment_id) {
        await ensureDraftInvoice(invoice.assignment_id, uid);
      }
      setTripId(invoice.trip_id);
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
    }
    const { data: ev } = await supabase
      .from("invoice_events")
      .select("id, label, location, occurred_at, odometer")
      .eq("invoice_id", invoice.id)
      .order("sort_order");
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
    setEvents((list) => list.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }

  async function persistEvents() {
    for (const row of events) {
      const stamp = combineEventDateTime(row.occurred_date, row.occurred_time, jobDate);
      if (!stamp.ok) return stamp.reason;
      const { error } = await supabase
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
    }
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
    for (const row of expenses) {
      if (!row.details.trim() && !parsePoundAmount(row.amount)) continue;
      const stamp = combineEventDateTime(row.occurred_date, row.occurred_time, jobDate);
      if (!stamp.ok) return stamp.reason;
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
        if (error || !data) return error?.message ?? "Could not save an expense.";
        next.push({ ...row, id: data.id });
      } else {
        const { error } = await supabase.from("expenses").update(payload).eq("id", row.id);
        if (error) return error.message;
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
    if (!tripId) return;
    if (status !== InvoiceStatus.Draft && status !== InvoiceStatus.Returned) return;
    const asg = Array.isArray(assignmentId) ? assignmentId[0] : assignmentId;

    async function checkShiftShape() {
      if (!shapeReady.current || shapePromptOpen.current || !tripId) return;
      const { data, error } = await supabase.rpc("trip_is_last_shift_leg", { p_trip_id: tripId });
      if (error) return;
      const isLast = data === true;
      const { data: eventRows } = invoiceId
        ? await supabase.from("invoice_events").select("label").eq("invoice_id", invoiceId)
        : { data: [] as { label: string }[] };
      const labels = (eventRows ?? []).map((e) => e.label);
      const { data: crew } = await supabase.from("assignments").select("status").eq("trip_id", tripId);
      const crewHadStartedOrAccepted = (crew ?? []).some(
        (a) => a.status === "accepted" || a.status === "live" || a.status === "completed",
      );
      let nextReference: string | null = null;
      const { data: thisTrip } = await supabase.from("trips").select("shift_id, leg").eq("id", tripId).maybeSingle();
      if (thisTrip?.shift_id) {
        const { data: sibs } = await supabase.from("trips").select("leg, reference").eq("shift_id", thisTrip.shift_id);
        nextReference = sibs?.find((t) => t.leg === thisTrip.leg + 1)?.reference ?? null;
      }
      const shouldWarn = shouldWarnLastLegBecameOvernight({
        tripLeg: tripLegRef.current,
        isLast,
        hasFinishTask: labels.some(isFinishTaskEvent),
        hasHomeBaseRows: labels.some(isHomeBaseEvent),
        crewHadStartedOrAccepted,
      });
      if (!shouldWarn) return;
      shapePromptOpen.current = true;
      Alert.alert("This shift changed", shiftShapeChangeNotice({ nextReference }), [
        {
          text: "Update this report",
          onPress: () => {
            void (async () => {
              await persistAllRef.current();
              const { data: session } = await supabase.auth.getSession();
              if (asg && session?.session) await ensureDraftInvoice(asg, session.session.user.id);
              includeHomeBaseRef.current = false;
              await loadRef.current();
            })();
          },
        },
      ]);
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
  }, [tripId, status, assignmentId, invoiceId]);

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
    setMessage(error?.message ?? "Draft saved.");
  }

  async function saveToDriver() {
    if (!invoiceId) return;
    setBusy(true);
    setMessage(null);
    const persistError = await persistAll();
    if (persistError) {
      setBusy(false);
      setMessageOk(false);
      setMessage(persistError);
      return;
    }
    await supabase.from("invoices").update({ no_expenses: noExpenses, title: title.trim() }).eq("id", invoiceId);
    const { error } = await supabase.rpc("copy_journey_to_partner_draft", { p_from_invoice: invoiceId });
    setBusy(false);
    setMessageOk(!error);
    setMessage(error?.message ?? "Journey copied onto the driver’s draft. A partial draft is enough. Expenses were not copied.");
  }

  function confirmSubmit() {
    Alert.alert(
      "Check this report",
      `Check the journey details and the invoice title before sending to admin.\n\nTitle:\n${title.trim()}`,
      [
        { text: "Go back" },
        { text: "Send for review", onPress: () => void submit() },
      ],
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
    const { data: rateRow } = await supabase.from("profiles").select("hourly_rate").eq("id", session.session.user.id).maybeSingle();
    const rate = rateRow?.hourly_rate != null ? Number(rateRow.hourly_rate) : hourlyRate;
    mapped.hourlyRate = rate;
    const snapshot = JSON.parse(serializeForCompare(mapped)) as Record<string, unknown>;
    const { data: updated, error } = await supabase
      .from("invoices")
      .update({
        no_expenses: noExpenses,
        title: title.trim(),
        status: InvoiceStatus.InReview,
        last_submitted_snapshot: snapshot,
      })
      .eq("id", invoiceId)
      .select("id, status")
      .maybeSingle();
    setBusy(false);
    if (error || !updated) {
      setMessageOk(false);
      setMessage(error?.message ?? "Could not send for review. Try again.");
      return;
    }
    setStatus(InvoiceStatus.InReview);
    setMessageOk(true);
    setMessage(
      linkedAssignmentId
        ? "Sent for review. It is now on the admin Invoices page. When you are finished on site, Complete trip from Your trips."
        : "Sent for review. It is now on the admin Invoices page.",
    );
  }

  const editable = status === InvoiceStatus.Draft || status === InvoiceStatus.Returned;
  const isPassenger = ownerRole === TripRole.Passenger;
  const visibleEvents = events.filter(
    (e) =>
      (includeHomeBase || !isHomeBaseEvent(e.label)) && (firstMovement || !isFirstMovementOnlyEvent(e.label)),
  );
  const hours = hoursFromEvents(
    visibleEvents.map((e) => {
      const stamp = combineEventDateTime(e.occurred_date, e.occurred_time, jobDate);
      return { occurredAt: stamp.ok ? stamp.iso : null };
    }),
  );
  const miles = milesFromEvents(visibleEvents.map((e) => ({ odometer: e.odometer })));
  const pay = timePay(hours, hourlyRate);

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
        <InvoiceStatusBadge status={status} />
      </View>
      <Text style={ui.fieldLabel}>Invoice title</Text>
      <TextInput
        style={ui.input}
        placeholder="Date · Leg · reference"
        placeholderTextColor={colors.muted}
        editable={editable}
        value={title}
        onChangeText={setTitle}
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
            onChangeText={(v) => patchEvent(row.id, { odometer: v ? Number(v) : null })}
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
            <Pressable style={ui.secondary} onPress={saveToDriver} disabled={busy}>
              <Text style={ui.secondaryText}>Copy times to the driver’s report</Text>
            </Pressable>
          ) : null}
          <Pressable style={ui.button} onPress={confirmSubmit} disabled={busy}>
            <Text style={ui.buttonText}>Submit for review</Text>
          </Pressable>
        </>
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
