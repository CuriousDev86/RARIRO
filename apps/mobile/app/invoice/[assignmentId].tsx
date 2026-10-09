import {
  AccountRole,
  InvoiceStatus,
  TripRole,
  canSubmitForReview,
  defaultInvoiceTitle,
  formatJobDate,
  serializeForCompare,
  type Invoice,
} from "@rariro/domain";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Alert, Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { leaveDetail } from "../../lib/nav";
import { InvoiceStatusBadge } from "../../lib/status-badge";
import { supabase } from "../../lib/supabase";

type EventRow = {
  id: string;
  label: string;
  location: string | null;
  occurred_at: string | null;
  odometer: number | null;
};

type ExpenseRow = {
  id: string;
  occurred_at: string | null;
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

function parseClock(value: string): { hours: number; minutes: number } | null {
  const match = value.trim().match(/^(\d{1,2})[:.](\d{2})(?::(\d{2}))?$/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

function addDays(isoDate: string, days: number): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const next = new Date(Date.UTC(year, month - 1, day + days));
  return next.toISOString().slice(0, 10);
}

function padClock(hours: number, minutes: number): string {
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}:00`;
}

/** UK 09/10/2026 or ISO 2026-10-09. */
function parseOptionalDate(value: string): string | null {
  const iso = value.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const uk = value.trim().match(/^(\d{1,2})[/.\\-](\d{1,2})[/.\\-](\d{4})$/);
  if (!uk) return null;
  const day = Number(uk[1]);
  const month = Number(uk[2]);
  const year = Number(uk[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function formatUkDateTime(isoDate: string, hours: number, minutes: number): string {
  const [year, month, day] = isoDate.split("-");
  return `${day}/${month}/${year} ${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

/** Time-only uses the job date. Optional date: 09/10/2026 04:09. Overnight roll only when the date is omitted. */
function toTimestamp(value: string | null, jobDate: string | null, previousIso: string | null): string | null {
  if (!value?.trim()) return null;
  const raw = value.trim().replace(",", " ");
  const withDate = raw.match(/^(.+?)\s+(\d{1,2}[:.]\d{2}(?::\d{2})?)$/);
  if (withDate) {
    const day = parseOptionalDate(withDate[1]);
    const clock = parseClock(withDate[2]);
    if (day && clock) return `${day}T${padClock(clock.hours, clock.minutes)}`;
  }
  const clock = parseClock(raw);
  if (clock) {
    const day = jobDate && /^\d{4}-\d{2}-\d{2}/.test(jobDate) ? jobDate.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const time = padClock(clock.hours, clock.minutes);
    let iso = `${day}T${time}`;
    if (previousIso) {
      const prev = Date.parse(previousIso);
      const cur = Date.parse(iso);
      if (!Number.isNaN(prev) && !Number.isNaN(cur) && cur < prev) {
        iso = `${addDays(day, 1)}T${time}`;
      }
    }
    return iso;
  }
  const v = raw.replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return `${v}:00`;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(v)) return v;
  return null;
}

function displayTime(value: string | null, _jobDate: string | null): string {
  if (!value) return "";
  const t = value.trim();
  if (parseClock(t)) {
    const clock = parseClock(t)!;
    return `${String(clock.hours).padStart(2, "0")}:${String(clock.minutes).padStart(2, "0")}`;
  }
  const iso = t.replace(" ", "T");
  if (!/^\d{4}-\d{2}-\d{2}T/.test(iso)) return t;
  const datePart = iso.slice(0, 10);
  const timePart = iso.slice(11, 16);
  const [hours, minutes] = timePart.split(":").map(Number);
  if (!datePart || Number.isNaN(hours) || Number.isNaN(minutes)) return t;
  return formatUkDateTime(datePart, hours, minutes);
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

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session || !assignmentId) {
      router.replace("/");
      return;
    }
    const { data: byAssignment } = await supabase
      .from("invoices")
      .select(
        "id, assignment_id, status, owner_role, no_expenses, trip_reference, owner_name, counterpart_name, job_date, title, route, trip_leg",
      )
      .eq("assignment_id", assignmentId)
      .eq("owner_id", session.session.user.id)
      .maybeSingle();
    const { data: byId } = byAssignment
      ? { data: byAssignment }
      : await supabase
          .from("invoices")
          .select(
            "id, assignment_id, status, owner_role, no_expenses, trip_reference, owner_name, counterpart_name, job_date, title, route, trip_leg",
          )
          .eq("id", assignmentId)
          .eq("owner_id", session.session.user.id)
          .maybeSingle();
    const invoice = byAssignment ?? byId ?? null;
    if (!invoice) {
      setMessage("No draft yet. Accept the trip first.");
      return;
    }
    setInvoiceId(invoice.id);
    setLinkedAssignmentId(invoice.assignment_id);
    setStatus(invoice.status);
    setOwnerRole(invoice.owner_role);
    setNoExpenses(invoice.no_expenses);
    setHeader(`${invoice.owner_name} · ${invoice.trip_reference ?? ""}`);
    setJobDate(invoice.job_date);
    setTitle(
      invoice.title?.trim() ||
        defaultInvoiceTitle({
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
    const { data: ev } = await supabase
      .from("invoice_events")
      .select("id, label, location, occurred_at, odometer")
      .eq("invoice_id", invoice.id)
      .order("sort_order");
    setEvents(ev ?? []);
    const { data: ex } = await supabase
      .from("expenses")
      .select("id, occurred_at, details, location, amount")
      .eq("invoice_id", invoice.id)
      .order("created_at");
    setExpenses(
      (ex ?? []).map((row) => ({
        id: row.id,
        occurred_at: row.occurred_at,
        details: row.details,
        location: row.location,
        amount: row.amount == null || row.amount === "" ? "" : Number(row.amount).toFixed(2),
      })),
    );
  }, [assignmentId]);

  useEffect(() => {
    void load();
  }, [load]);

  function patchEvent(id: string, patch: Partial<EventRow>) {
    setEvents((list) => list.map((e) => (e.id === id ? { ...e, ...patch } : e)));
  }

  async function persistEvents() {
    let previous: string | null = null;
    for (const row of events) {
      const occurredAt = toTimestamp(row.occurred_at, jobDate, previous);
      if (row.occurred_at?.trim() && !occurredAt) {
        return `Use 04:09, or add a date like 09/10/2026 04:09. Time-only uses the job date (${jobDate ?? "today"}).`;
      }
      const { error } = await supabase
        .from("invoice_events")
        .update({
          location: row.location,
          occurred_at: occurredAt,
          odometer: row.odometer,
        })
        .eq("id", row.id)
        .select("id")
        .maybeSingle();
      if (error) return error.message;
      if (occurredAt) previous = occurredAt;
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
      const occurredAt = row.occurred_at?.trim() ? toTimestamp(row.occurred_at, jobDate, null) : null;
      const payload = {
        details: row.details.trim() || "Expense",
        location: row.location,
        amount: parsePoundAmount(row.amount),
        occurred_at: occurredAt,
      };
      if (row.id.startsWith("tmp-")) {
        const { data, error } = await supabase
          .from("expenses")
          .insert({ invoice_id: invoiceId, ...payload })
          .select("id")
          .single();
        if (error || !data) return error?.message ?? "Could not save an expense.";
        next.push({ ...row, id: data.id, occurred_at: occurredAt });
      } else {
        const { error } = await supabase.from("expenses").update(payload).eq("id", row.id);
        if (error) return error.message;
        next.push({ ...row, occurred_at: occurredAt });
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
    setMessage(error?.message ?? "Journey copied onto the driver’s draft. Expenses were not copied.");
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
      expenses: expenses.map((e) => ({
        id: e.id,
        occurredAt: e.occurred_at,
        details: e.details,
        location: e.location,
        amount: parsePoundAmount(e.amount),
      })),
      events: events.reduce<Invoice["events"]>((list, e) => {
        const occurredAt = toTimestamp(e.occurred_at, jobDate, list.at(-1)?.occurredAt ?? null);
        list.push({
          id: e.id,
          label: e.label,
          location: e.location,
          occurredAt,
          odometer: e.odometer,
          mileagePhotoPath: null,
        });
        return list;
      }, []),
      lastSubmittedSnapshot: snapshotString(invoice.last_submitted_snapshot),
      returnReason: null,
      exportKind: null,
      exportedAt: null,
    };
    const check = canSubmitForReview(
      { id: session.session.user.id, accountRole: AccountRole.Field },
      mapped,
      { requireMileagePhotos: false },
    );
    if (!check.ok) {
      setBusy(false);
      setMessageOk(false);
      setMessage(check.reason);
      return;
    }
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
        ? "Sent for review. It is now on the admin Invoices page. Complete the job when you are finished on site."
        : "Sent for review. It is now on the admin Invoices page.",
    );
  }

  async function completeJob() {
    if (!linkedAssignmentId) return;
    setBusy(true);
    const { error } = await supabase
      .from("assignments")
      .update({ status: "completed" })
      .eq("id", linkedAssignmentId)
      .eq("status", "live");
    setBusy(false);
    if (error) {
      setMessageOk(false);
      setMessage(error.message);
      return;
    }
    setAssignmentStatus("completed");
    leaveDetail();
  }

  const editable = status === InvoiceStatus.Draft || status === InvoiceStatus.Returned;
  const isPassenger = ownerRole === TripRole.Passenger;

  return (
    <ScrollView style={styles.wrap} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={styles.sub}>
        {formatJobDate(jobDate)} · {header}
      </Text>
      <View style={{ marginVertical: 12 }}>
        <InvoiceStatusBadge status={status} />
      </View>
      <Text style={styles.cardTitle}>Invoice title</Text>
      <TextInput
        style={styles.input}
        placeholder="Date · Leg · reference · route"
        placeholderTextColor="#8b9aab"
        editable={editable}
        value={title}
        onChangeText={setTitle}
      />
      {events.map((row) => (
        <View key={row.id} style={styles.card}>
          <Text style={styles.cardTitle}>{row.label}</Text>
          <TextInput
            style={styles.input}
            placeholder="Location"
            placeholderTextColor="#8b9aab"
            editable={editable}
            value={row.location ?? ""}
            onChangeText={(location) => patchEvent(row.id, { location })}
          />
          <TextInput
            style={styles.input}
            placeholder="04:09 or 09/10/2026 04:09"
            placeholderTextColor="#8b9aab"
            editable={editable}
            value={displayTime(row.occurred_at, jobDate)}
            onChangeText={(occurred_at) => patchEvent(row.id, { occurred_at: occurred_at || null })}
          />
          <TextInput
            style={styles.input}
            placeholder="Odometer"
            placeholderTextColor="#8b9aab"
            editable={editable}
            keyboardType="numeric"
            value={row.odometer != null ? String(row.odometer) : ""}
            onChangeText={(v) => patchEvent(row.id, { odometer: v ? Number(v) : null })}
          />
        </View>
      ))}
      <View style={styles.row}>
        <Text style={styles.sub}>No expenses</Text>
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
          <Text style={styles.cardTitle}>Your expenses (not shared with your crewmate)</Text>
          {expenses.map((row) => (
            <View key={row.id} style={styles.card}>
              <TextInput
                style={styles.input}
                placeholder="What it was"
                placeholderTextColor="#8b9aab"
                editable={editable}
                value={row.details}
                onChangeText={(details) =>
                  setExpenses((list) => list.map((e) => (e.id === row.id ? { ...e, details } : e)))
                }
              />
              <TextInput
                style={styles.input}
                placeholder="Location"
                placeholderTextColor="#8b9aab"
                editable={editable}
                value={row.location ?? ""}
                onChangeText={(location) =>
                  setExpenses((list) => list.map((e) => (e.id === row.id ? { ...e, location } : e)))
                }
              />
              <TextInput
                style={styles.input}
                placeholder="04:09 or 09/10/2026 04:09"
                placeholderTextColor="#8b9aab"
                editable={editable}
                value={displayTime(row.occurred_at, jobDate)}
                onChangeText={(occurred_at) =>
                  setExpenses((list) => list.map((e) => (e.id === row.id ? { ...e, occurred_at: occurred_at || null } : e)))
                }
              />
              <View style={styles.amountRow}>
                <Text style={styles.pound}>£</Text>
                <TextInput
                  style={[styles.input, styles.amountInput]}
                  placeholder="0.00"
                  placeholderTextColor="#8b9aab"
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
                  <Text style={styles.linkText}>Remove</Text>
                </Pressable>
              ) : null}
            </View>
          ))}
          {editable ? (
            <Pressable
              style={styles.secondary}
              onPress={() =>
                setExpenses((list) => [
                  ...list,
                  { id: `tmp-${Date.now()}`, occurred_at: null, details: "", location: null, amount: "" },
                ])
              }
            >
              <Text style={styles.secondaryText}>Add expense</Text>
            </Pressable>
          ) : null}
        </>
      ) : null}
      {message ? <Text style={messageOk ? styles.msg : styles.error}>{message}</Text> : null}
      {editable ? (
        <>
          <Pressable style={styles.secondary} onPress={saveDraft} disabled={busy}>
            <Text style={styles.secondaryText}>{busy ? "Saving…" : "Save draft"}</Text>
          </Pressable>
          {isPassenger && linkedAssignmentId ? (
            <Pressable style={styles.secondary} onPress={saveToDriver} disabled={busy}>
              <Text style={styles.secondaryText}>Save journey to driver’s draft</Text>
            </Pressable>
          ) : null}
          <Pressable style={styles.button} onPress={confirmSubmit} disabled={busy}>
            <Text style={styles.buttonText}>Submit for review</Text>
          </Pressable>
        </>
      ) : null}
      {assignmentStatus === "live" ? (
        <Pressable style={[styles.button, { marginTop: 10 }]} onPress={completeJob} disabled={busy}>
          <Text style={styles.buttonText}>Complete job</Text>
        </Pressable>
      ) : null}
      {assignmentStatus === "completed" && status === InvoiceStatus.Returned ? (
        <Text style={styles.sub}>This job is complete. Finish the returned report here, then resubmit.</Text>
      ) : null}
      <Pressable style={styles.link} onPress={leaveDetail}>
        <Text style={styles.linkText}>Your trips</Text>
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  sub: { color: "#8b9aab", marginTop: 4 },
  status: { color: "#c44b3c", marginVertical: 12 },
  card: { borderWidth: 1, borderColor: "#243041", backgroundColor: "#151c24", borderRadius: 12, padding: 12, marginBottom: 10 },
  cardTitle: { color: "#e8eef4", fontWeight: "600", marginBottom: 8 },
  input: {
    borderWidth: 1,
    borderColor: "#243041",
    color: "#e8eef4",
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
  },
  amountRow: {
    flexDirection: "row",
    alignItems: "center",
    marginBottom: 8,
  },
  pound: { color: "#e8eef4", fontSize: 18, fontWeight: "600", marginRight: 8 },
  amountInput: { flex: 1, marginBottom: 0 },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginVertical: 12 },
  msg: { color: "#3d9a6a", marginBottom: 12 },
  error: { color: "#c44b3c", marginBottom: 12 },
  secondary: { borderWidth: 1, borderColor: "#243041", borderRadius: 10, padding: 14, alignItems: "center", marginBottom: 10 },
  secondaryText: { color: "#e8eef4", fontWeight: "600" },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 14, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "600" },
  link: { marginTop: 16 },
  linkText: { color: "#c44b3c", fontWeight: "600" },
});
