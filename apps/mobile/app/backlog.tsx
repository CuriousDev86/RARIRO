import { AssignmentStatus, InvoiceStatus, compareJobThenLeg, formatJobDate } from "@rariro/domain";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { InvoiceStatusBadge, StatusBadge } from "../lib/status-badge";
import { supabase } from "../lib/supabase";

type Item = {
  invoiceId: string;
  openId: string;
  assignmentStatus: string;
  reference: string;
  route: string | null;
  jobDate: string | null;
  leg: number | null;
  title: string | null;
  returnReason: string | null;
  status: string;
};

export default function BacklogScreen() {
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      router.replace("/");
      return;
    }
    const { data: invoices, error: qError } = await supabase
      .from("invoices")
      .select("id, assignment_id, trip_reference, route, job_date, trip_leg, title, return_reason, status, backlog_dismissed_at")
      .eq("owner_id", session.session.user.id)
      .in("status", [InvoiceStatus.Draft, InvoiceStatus.Returned])
      .is("backlog_dismissed_at", null);
    if (qError) {
      setError(qError.message);
      return;
    }
    const assignmentIds = (invoices ?? []).map((i) => i.assignment_id).filter(Boolean) as string[];
    const { data: asg } = assignmentIds.length
      ? await supabase.from("assignments").select("id, status").in("id", assignmentIds)
      : { data: [] as { id: string; status: string }[] };
    const ended = new Set(
      (asg ?? [])
        .filter((a) => a.status === AssignmentStatus.Completed || a.status === AssignmentStatus.Forfeited)
        .map((a) => a.id),
    );
    const statusById = Object.fromEntries((asg ?? []).map((a) => [a.id, a.status]));
    setItems(
      (invoices ?? [])
        .filter((i) => !i.assignment_id || ended.has(i.assignment_id))
        .map((i) => ({
          invoiceId: i.id,
          openId: (i.assignment_id as string | null) ?? i.id,
          assignmentStatus: i.assignment_id ? (statusById[i.assignment_id] ?? "") : "custom",
          reference: i.trip_reference ?? "Trip",
          route: i.route,
          jobDate: i.job_date,
          leg: i.trip_leg,
          title: i.title,
          returnReason: i.return_reason,
          status: i.status,
        }))
        .sort((a, b) => compareJobThenLeg({ jobDate: a.jobDate, leg: a.leg }, { jobDate: b.jobDate, leg: b.leg })),
    );
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  function dismiss(invoiceId: string) {
    Alert.alert(
      "Dismiss this report?",
      "You will not finish it from backlog. Later you will have to create a custom invoice if you still need to bill this job.",
      [
        { text: "Keep it" },
        {
          text: "Dismiss",
          style: "destructive",
          onPress: () => {
            void (async () => {
              const { error: dError } = await supabase
                .from("invoices")
                .update({ backlog_dismissed_at: new Date().toISOString() })
                .eq("id", invoiceId);
              if (dError) setError(dError.message);
              else await load();
            })();
          },
        },
      ],
    );
  }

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
      <Text style={styles.title}>Invoice backlog</Text>
      <Text style={styles.sub}>
        Reports still to finish after a job is no longer Live — including when your crewmate completed or forfeited —
        and custom invoices you started yourself. Oldest first.
      </Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {items.length === 0 ? <Text style={styles.sub}>Nothing in the backlog.</Text> : null}
      {items.map((item) => (
        <View key={item.invoiceId} style={styles.card}>
          <View style={styles.badgeRow}>
            <StatusBadge status={item.assignmentStatus} />
            <InvoiceStatusBadge status={item.status} />
          </View>
          <Text style={styles.leg}>
            {formatJobDate(item.jobDate)} · Leg {item.leg || "—"}
          </Text>
          <Text style={styles.cardTitle}>{item.title || item.reference}</Text>
          <Text style={styles.cardBody}>{item.route ?? "No route"}</Text>
          {item.returnReason ? <Text style={styles.reason}>{item.returnReason}</Text> : null}
          <Link href={`/invoice/${item.openId}`} asChild>
            <Pressable style={styles.button}>
              <Text style={styles.buttonText}>Open transit report</Text>
            </Pressable>
          </Link>
          <Pressable style={styles.secondary} onPress={() => dismiss(item.invoiceId)}>
            <Text style={styles.secondaryText}>Dismiss</Text>
          </Pressable>
        </View>
      ))}
      <Link href="/custom" asChild>
        <Pressable style={styles.button}>
          <Text style={styles.buttonText}>New custom invoice</Text>
        </Pressable>
      </Link>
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
  reason: { color: "#f0a090", marginTop: 8, lineHeight: 20 },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 12, alignItems: "center", marginTop: 12 },
  buttonText: { color: "white", fontWeight: "600" },
  secondary: { borderWidth: 1, borderColor: "#243041", borderRadius: 10, padding: 12, alignItems: "center", marginTop: 8 },
  secondaryText: { color: "#e8eef4", fontWeight: "600" },
  link: { marginTop: 16 },
  linkText: { color: "#c44b3c", fontWeight: "600" },
});
