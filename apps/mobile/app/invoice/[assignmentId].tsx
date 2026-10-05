import {
  AccountRole,
  InvoiceStatus,
  TripRole,
  canSubmitForReview,
  serializeForCompare,
  type Invoice,
} from "@rariro/domain";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, ScrollView, StyleSheet, Switch, Text, TextInput, View } from "react-native";
import { supabase } from "../../lib/supabase";

type EventRow = {
  id: string;
  label: string;
  location: string | null;
  occurred_at: string | null;
  odometer: number | null;
};

function toTimestamp(value: string | null): string | null {
  if (!value?.trim()) return null;
  const v = value.trim().replace(" ", "T");
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) return `${v}:00`;
  return v;
}

function displayTime(value: string | null): string {
  if (!value) return "";
  return value.replace("T", " ").slice(0, 16);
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
  const [header, setHeader] = useState("Transit report");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session || !assignmentId) {
      router.replace("/");
      return;
    }
    const { data: invoice } = await supabase
      .from("invoices")
      .select("id, status, owner_role, no_expenses, trip_reference, owner_name, counterpart_name")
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
    await Promise.all(
      events.map((row) =>
        supabase
          .from("invoice_events")
          .update({
            location: row.location,
            occurred_at: toTimestamp(row.occurred_at),
            odometer: row.odometer,
          })
          .eq("id", row.id),
      ),
    );
  }

  async function saveDraft() {
    if (!invoiceId) return;
    setBusy(true);
    setMessage(null);
    await persistEvents();
    await supabase.from("invoices").update({ no_expenses: noExpenses }).eq("id", invoiceId);
    setBusy(false);
    setMessage("Draft saved.");
  }

  async function submit() {
    setMessage(null);
    const { data: session } = await supabase.auth.getSession();
    if (!session.session || !invoiceId) return;
    setBusy(true);
    await persistEvents();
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
      events: events.map((e) => ({
        id: e.id,
        label: e.label,
        location: e.location,
        occurredAt: toTimestamp(e.occurred_at),
        odometer: e.odometer,
        mileagePhotoPath: null,
      })),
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
      setMessage(check.reason);
      return;
    }
    const snapshot = JSON.parse(serializeForCompare(mapped)) as Record<string, unknown>;
    const { error } = await supabase
      .from("invoices")
      .update({
        no_expenses: noExpenses,
        status: InvoiceStatus.InReview,
        last_submitted_snapshot: snapshot,
      })
      .eq("id", invoiceId);
    setBusy(false);
    if (error) {
      setMessage(error.message);
      return;
    }
    setStatus(InvoiceStatus.InReview);
    setMessage("Sent for review.");
  }

  const editable = status === InvoiceStatus.Draft || status === InvoiceStatus.Returned;
  const isDriver = ownerRole === TripRole.Driver;

  return (
    <ScrollView style={styles.wrap} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={styles.title}>Transit report</Text>
      <Text style={styles.sub}>{header}</Text>
      <Text style={styles.status}>Status: {status.replace("_", " ")}</Text>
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
            placeholder="Date/time (YYYY-MM-DD HH:mm)"
            placeholderTextColor="#8b9aab"
            editable={editable}
            value={displayTime(row.occurred_at)}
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
      {message ? <Text style={styles.msg}>{message}</Text> : null}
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
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 48 },
  sub: { color: "#8b9aab", marginTop: 8 },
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
  secondary: { borderWidth: 1, borderColor: "#243041", borderRadius: 10, padding: 14, alignItems: "center", marginBottom: 10 },
  secondaryText: { color: "#e8eef4", fontWeight: "600" },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 14, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "600" },
});
