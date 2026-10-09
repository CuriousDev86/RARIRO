import { InvoiceStatus, compareJobDate, formatJobDate } from "@rariro/domain";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { InvoiceStatusBadge } from "../lib/status-badge";
import { supabase } from "../lib/supabase";

type Item = {
  assignmentId: string;
  reference: string;
  route: string | null;
  jobDate: string | null;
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
      .select("assignment_id, trip_reference, route, job_date, return_reason, status")
      .eq("owner_id", session.session.user.id)
      .eq("status", InvoiceStatus.Returned);
    if (qError) {
      setError(qError.message);
      return;
    }
    const assignmentIds = (invoices ?? []).map((i) => i.assignment_id).filter(Boolean) as string[];
    const { data: asg } = assignmentIds.length
      ? await supabase.from("assignments").select("id, status").in("id", assignmentIds)
      : { data: [] as { id: string; status: string }[] };
    const completed = new Set((asg ?? []).filter((a) => a.status === "completed").map((a) => a.id));
    setItems(
      (invoices ?? [])
        .filter((i) => i.assignment_id && completed.has(i.assignment_id))
        .map((i) => ({
          assignmentId: i.assignment_id as string,
          reference: i.trip_reference ?? "Trip",
          route: i.route,
          jobDate: i.job_date,
          returnReason: i.return_reason,
          status: i.status,
        }))
        .sort((a, b) => compareJobDate(a.jobDate, b.jobDate)),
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
      <Text style={styles.title}>Invoice backlog</Text>
      <Text style={styles.sub}>
        Reports the admin sent back on jobs you already completed. Fix and resubmit here — you do not start the trip
        again.
      </Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {items.length === 0 ? <Text style={styles.sub}>Nothing in the backlog.</Text> : null}
      {items.map((item) => (
        <View key={item.assignmentId} style={styles.card}>
          <InvoiceStatusBadge status={item.status} />
          <Text style={styles.leg}>{formatJobDate(item.jobDate)}</Text>
          <Text style={styles.cardTitle}>{item.reference}</Text>
          <Text style={styles.cardBody}>{item.route ?? "No route"}</Text>
          {item.returnReason ? <Text style={styles.reason}>{item.returnReason}</Text> : null}
          <Link href={`/invoice/${item.assignmentId}`} asChild>
            <Pressable style={styles.button}>
              <Text style={styles.buttonText}>Update report</Text>
            </Pressable>
          </Link>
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
  sub: { color: "#8b9aab", marginTop: 8, marginBottom: 16, lineHeight: 20 },
  error: { color: "#c44b3c", marginBottom: 12 },
  card: { borderWidth: 1, borderColor: "#243041", backgroundColor: "#151c24", borderRadius: 12, padding: 16, marginBottom: 12 },
  leg: { color: "#8b9aab", fontSize: 12, letterSpacing: 1, textTransform: "uppercase", marginTop: 10 },
  cardTitle: { color: "#e8eef4", fontWeight: "600", marginTop: 6 },
  cardBody: { color: "#8b9aab", marginTop: 8, lineHeight: 20 },
  reason: { color: "#f0a090", marginTop: 8, lineHeight: 20 },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 12, alignItems: "center", marginTop: 12 },
  buttonText: { color: "white", fontWeight: "600" },
  link: { marginTop: 16 },
  linkText: { color: "#c44b3c", fontWeight: "600" },
});
