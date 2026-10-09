import { AssignmentStatus, InvoiceStatus, compareHistoryNewestFirst, formatJobDate } from "@rariro/domain";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { InvoiceStatusBadge, StatusBadge } from "../lib/status-badge";
import { supabase } from "../lib/supabase";

type Row = {
  id: string;
  openId: string;
  trip_role: string;
  status: string;
  invoiceStatus: string | null;
  jobDate: string | null;
  leg: number;
  reference: string;
  route: string | null;
  custom: boolean;
};

export default function HistoryScreen() {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      router.replace("/");
      return;
    }
    const { data, error: qError } = await supabase
      .from("assignments")
      .select("id, trip_id, trip_role, status")
      .eq("user_id", session.session.user.id)
      .in("status", [AssignmentStatus.Completed, AssignmentStatus.Forfeited]);
    if (qError) {
      setError(qError.message);
      return;
    }
    const list = data ?? [];
    const tripIds = [...new Set(list.map((r) => r.trip_id))];
    const { data: trips, error: tError } = tripIds.length
      ? await supabase.from("trips").select("id, reference, leg, route, job_date").in("id", tripIds)
      : { data: [] as { id: string; reference: string; leg: number; route: string | null; job_date: string | null }[], error: null };
    if (tError) {
      setError(tError.message);
      return;
    }
    const tripById = Object.fromEntries((trips ?? []).map((t) => [t.id, t]));
    const ids = list.map((r) => r.id);
    const { data: invoices } = ids.length
      ? await supabase.from("invoices").select("assignment_id, status").eq("owner_id", session.session.user.id).in("assignment_id", ids)
      : { data: [] as { assignment_id: string; status: string }[] };
    const invoiceByAsg = Object.fromEntries((invoices ?? []).map((i) => [i.assignment_id, i.status]));
    const { data: customs } = await supabase
      .from("invoices")
      .select("id, owner_role, status, job_date, trip_leg, trip_reference, route")
      .eq("owner_id", session.session.user.id)
      .is("assignment_id", null)
      .in("status", [InvoiceStatus.InReview, InvoiceStatus.Accepted, InvoiceStatus.Exported]);
    const tripRows: Row[] = list.map((r) => {
      const trip = tripById[r.trip_id];
      return {
        id: r.id,
        openId: r.id,
        trip_role: r.trip_role,
        status: r.status,
        invoiceStatus: invoiceByAsg[r.id] ?? null,
        jobDate: trip?.job_date ?? null,
        leg: trip?.leg ?? 0,
        reference: trip?.reference ?? "Trip",
        route: trip?.route ?? null,
        custom: false,
      };
    });
    const customRows: Row[] = (customs ?? []).map((i) => ({
      id: i.id,
      openId: i.id,
      trip_role: i.owner_role,
      status: "custom",
      invoiceStatus: i.status,
      jobDate: i.job_date,
      leg: i.trip_leg ?? 0,
      reference: i.trip_reference ?? "Custom",
      route: i.route,
      custom: true,
    }));
    setRows(
      [...tripRows, ...customRows].sort((a, b) =>
        compareHistoryNewestFirst({ jobDate: a.jobDate, leg: a.leg }, { jobDate: b.jobDate, leg: b.leg }),
      ),
    );
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  return (
    <ScrollView
      style={styles.wrap}
      contentContainerStyle={{ paddingBottom: 40 }}
      refreshControl={
        <RefreshControl
          refreshing={refreshing}
          onRefresh={async () => {
            setRefreshing(true);
            await load();
            setRefreshing(false);
          }}
          tintColor="#c44b3c"
        />
      }
    >
      <Text style={styles.title}>Trip history</Text>
      <Text style={styles.sub}>
        Jobs you went Live on, then completed — jobs that were Live but forfeited — and custom invoices once sent.
        Newest first. When admin exports your report it shows as Exported.
      </Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {rows.length === 0 ? <Text style={styles.sub}>No completed or forfeited trips yet.</Text> : null}
      {rows.map((row) => (
        <View key={row.id} style={styles.card}>
          <View style={styles.badgeRow}>
            <StatusBadge status={row.status} />
            {row.invoiceStatus ? <InvoiceStatusBadge status={row.invoiceStatus} /> : null}
          </View>
          <Text style={styles.leg}>
            {formatJobDate(row.jobDate)} · Leg {row.leg || "—"}
          </Text>
          <Text style={styles.cardTitle}>{row.reference}</Text>
          <Text style={styles.cardBody}>
            {row.trip_role} · {row.route ?? "No route"}
          </Text>
          {row.custom || row.status === AssignmentStatus.Completed ? (
            <Link href={`/invoice/${row.openId}`} asChild>
              <Pressable style={styles.button}>
                <Text style={styles.buttonText}>
                  {row.invoiceStatus === "returned" || row.invoiceStatus === "draft" ? "Open transit report" : "View transit report"}
                </Text>
              </Pressable>
            </Link>
          ) : (
            <Text style={styles.note}>This job was forfeited. It did not complete.</Text>
          )}
        </View>
      ))}
      <Link href="/home" replace asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Your trips</Text>
        </Pressable>
      </Link>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 48 },
  sub: { color: "#8b9aab", marginTop: 12, marginBottom: 16, lineHeight: 22 },
  error: { color: "#c44b3c", marginBottom: 12 },
  card: { borderWidth: 1, borderColor: "#243041", backgroundColor: "#151c24", borderRadius: 12, padding: 16, marginBottom: 12 },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  leg: { color: "#8b9aab", fontSize: 12, letterSpacing: 1, textTransform: "uppercase", marginTop: 4 },
  cardTitle: { color: "#e8eef4", fontWeight: "600", marginTop: 6 },
  cardBody: { color: "#8b9aab", marginTop: 8, lineHeight: 20 },
  note: { color: "#8b9aab", marginTop: 12, lineHeight: 20 },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 12, alignItems: "center", marginTop: 12 },
  buttonText: { color: "white", fontWeight: "600" },
  link: { marginTop: 16 },
  linkText: { color: "#c44b3c", fontWeight: "600" },
});
