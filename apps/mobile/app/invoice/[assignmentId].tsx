import {
  AccountRole,
  InvoiceStatus,
  TripRole,
  canSubmitForReview,
  formatJobDate,
  serializeForCompare,
  type Invoice,
} from "@rariro/domain";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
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

/** Accepts "04:09", "4.09", or "2026-10-08 04:09". Time-only uses the job date; overnight times roll to the next day. */
function toTimestamp(value: string | null, jobDate: string | null, previousIso: string | null): string | null {
  if (!value?.trim()) return null;
  const raw = value.trim();
  const clock = parseClock(raw);
  if (clock) {
    const day = jobDate && /^\d{4}-\d{2}-\d{2}/.test(jobDate) ? jobDate.slice(0, 10) : new Date().toISOString().slice(0, 10);
    const time = `${String(clock.hours).padStart(2, "0")}:${String(clock.minutes).padStart(2, "0")}:00`;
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

function displayTime(value: string | null, jobDate: string | null): string {
  if (!value) return "";
  const t = value.trim();
  if (parseClock(t)) {
    const clock = parseClock(t)!;
    return `${String(clock.hours).padStart(2, "0")}:${String(clock.minutes).padStart(2, "0")}`;
  }
  const iso = t.replace(" ", "T");
  const datePart = iso.slice(0, 10);
  const timePart = iso.includes("T") ? iso.slice(11, 16) : "";
  if (jobDate && datePart === jobDate.slice(0, 10) && timePart) return timePart;
  return iso.replace("T", " ").slice(0, 16);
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
  const [message, setMessage] = useState<string | null>(null);
  const [messageOk, setMessageOk] = useState(true);
  const [header, setHeader] = useState("Transit report");
  const [jobDate, setJobDate] = useState<string | null>(null);
  const [assignmentStatus, setAssignmentStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session || !assignmentId) {
      router.replace("/");
      return;
    }
    const { data: invoice } = await supabase
      .from("invoices")
      .select("id, status, owner_role, no_expenses, trip_reference, owner_name, counterpart_name, job_date")
      .eq("assignment_id", assignmentId)
      .eq("owner_id", session.session.user.id)
      .maybeSingle();
    if (!invoice) {
      setMessage("No draft yet. Accept the trip first.");
      return;
    }
    setInvoiceId(invoice.id);
    setStatus(invoice.status);
    setOwnerRole(invoice.owner_role);
    setNoExpenses(invoice.no_expenses);
    setHeader(`${invoice.owner_name} · ${invoice.trip_reference ?? ""}`);
    setJobDate(invoice.job_date);
    const { data: asg } = await supabase.from("assignments").select("status").eq("id", assignmentId).maybeSingle();
    setAssignmentStatus(asg?.status ?? null);
    const { data: ev } = await supabase
      .from("invoice_events")
      .select("id, label, location, occurred_at, odometer")
      .eq("invoice_id", invoice.id)
      .order("sort_order");
    setEvents(ev ?? []);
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
        return `Use a time like 04:09 (job date ${jobDate ?? "today"} is added for you).`;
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

  async function saveDraft() {
    if (!invoiceId) return;
    setBusy(true);
    setMessage(null);
    const persistError = await persistEvents();
    if (persistError) {
      setMessageOk(false);
      setBusy(false);
      setMessage(persistError);
      return;
    }
    const { error } = await supabase.from("invoices").update({ no_expenses: noExpenses }).eq("id", invoiceId).select("id").maybeSingle();
    setBusy(false);
    setMessageOk(!error);
    setMessage(error?.message ?? "Draft saved.");
  }

  async function submit() {
    setMessage(null);
    const { data: session } = await supabase.auth.getSession();
    if (!session.session || !invoiceId) return;
    setBusy(true);
    const persistError = await persistEvents();
    if (persistError) {
      setBusy(false);
      setMessageOk(false);
      setMessage(persistError);
      return;
    }
    const { data: invoice } = await supabase
      .from("invoices")
      .select(
        "id, origin, status, owner_id, owner_role, counterpart_id, no_expenses, trip_reference, route, job_date, last_submitted_snapshot",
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
      assignmentId: assignmentId ?? null,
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
      noExpenses,
      expenses: [],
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
    setMessage("Sent for review. It is now on the admin Invoices page. Complete the job when you are finished on site.");
  }

  async function completeJob() {
    if (!assignmentId) return;
    setBusy(true);
    const { error } = await supabase
      .from("assignments")
      .update({ status: "completed" })
      .eq("id", assignmentId)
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
  const isDriver = ownerRole === TripRole.Driver;

  return (
    <ScrollView style={styles.wrap} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={styles.sub}>
        {formatJobDate(jobDate)} · {header}
      </Text>
      <View style={{ marginVertical: 12 }}>
        <InvoiceStatusBadge status={status} />
      </View>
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
            placeholder="Time (e.g. 04:09)"
            placeholderTextColor="#8b9aab"
            editable={editable}
            value={displayTime(row.occurred_at, jobDate)}
            onChangeText={(occurred_at) => patchEvent(row.id, { occurred_at: occurred_at || null })}
          />
          {isDriver ? (
            <TextInput
              style={styles.input}
              placeholder="Odometer"
              placeholderTextColor="#8b9aab"
              editable={editable}
              keyboardType="numeric"
              value={row.odometer != null ? String(row.odometer) : ""}
              onChangeText={(v) => patchEvent(row.id, { odometer: v ? Number(v) : null })}
            />
          ) : null}
        </View>
      ))}
      <View style={styles.row}>
        <Text style={styles.sub}>No expenses</Text>
        <Switch value={noExpenses} disabled={!editable} onValueChange={setNoExpenses} />
      </View>
      {message ? <Text style={messageOk ? styles.msg : styles.error}>{message}</Text> : null}
      {editable ? (
        <>
          <Pressable style={styles.secondary} onPress={saveDraft} disabled={busy}>
            <Text style={styles.secondaryText}>{busy ? "Saving…" : "Save draft"}</Text>
          </Pressable>
          <Pressable style={styles.button} onPress={submit} disabled={busy}>
            <Text style={styles.buttonText}>Submit for review</Text>
          </Pressable>
        </>
      ) : null}
      {assignmentStatus === "live" && (status === InvoiceStatus.InReview || status === InvoiceStatus.Accepted) ? (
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
