import { AssignmentStatus } from "@rariro/domain";
import { Link, router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { ensureDraftInvoice } from "../lib/ensure-draft-invoice";
import { supabase } from "../lib/supabase";

type Row = {
  id: string;
  trip_role: string;
  status: string;
  car_id: string;
  trips: {
    id: string;
    reference: string;
    leg: number;
    route: string | null;
    job_date: string | null;
    status: string;
  } | null;
};

export default function HomeScreen() {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      router.replace("/");
      return;
    }
    const { data, error: qError } = await supabase
      .from("assignments")
      .select("id, trip_id, trip_role, status, car_id")
      .eq("user_id", session.session.user.id)
      .in("status", ["pending_accept", "accepted"]);
    if (qError) {
      setError(qError.message);
      return;
    }
    const list = data ?? [];
    const tripIds = [...new Set(list.map((r) => r.trip_id))];
    type TripMini = NonNullable<Row["trips"]>;
    const { data: tripRows } = tripIds.length
      ? await supabase.from("trips").select("id, reference, leg, route, job_date, status").in("id", tripIds)
      : { data: [] as TripMini[] };
    const tripById = Object.fromEntries((tripRows ?? []).map((t) => [t.id, t]));
    setRows(
      list.map((r) => ({
        id: r.id,
        trip_role: r.trip_role,
        status: r.status,
        car_id: r.car_id,
        trips: tripById[r.trip_id] ?? null,
      })),
    );
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function accept(id: string) {
    setError(null);
    const { data: session } = await supabase.auth.getSession();
    const { error: uError } = await supabase
      .from("assignments")
      .update({ status: AssignmentStatus.Accepted })
      .eq("id", id)
      .eq("status", AssignmentStatus.PendingAccept);
    if (uError) {
      setError(uError.message);
      return;
    }
    if (session.session) {
      const draft = await ensureDraftInvoice(id, session.session.user.id);
      if ("error" in draft) {
        setError(draft.error);
        await load();
        return;
      }
    }
    router.push(`/invoice/${id}`);
  }

  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>Your trips</Text>
      <Text style={styles.sub}>
        Accept an assigned trip, then file your own transit report. Only one live trip at a time.
      </Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {rows.length === 0 ? <Text style={styles.sub}>No assignments yet.</Text> : null}
      {rows.map((row) => {
        const trip = Array.isArray(row.trips) ? row.trips[0] : row.trips;
        return (
          <View key={row.id} style={styles.card}>
            <Text style={styles.leg}>Leg {trip?.leg ?? "—"}</Text>
            <Text style={styles.cardTitle}>{trip?.reference ?? "Trip"}</Text>
            <Text style={styles.cardBody}>
              {row.trip_role} · {trip?.route ?? "No route"} · {row.status.replace("_", " ")}
            </Text>
            {row.status === AssignmentStatus.PendingAccept ? (
              <Pressable style={styles.button} onPress={() => accept(row.id)}>
                <Text style={styles.buttonText}>Accept trip</Text>
              </Pressable>
            ) : (
              <Link href={`/invoice/${row.id}`} asChild>
                <Pressable style={styles.button}>
                  <Text style={styles.buttonText}>Open transit report</Text>
                </Pressable>
              </Link>
            )}
          </View>
        );
      })}
      <Link href="/history" asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Export history</Text>
        </Pressable>
      </Link>
      <Link href="/profile" asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Profile</Text>
        </Pressable>
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 48 },
  sub: { color: "#8b9aab", marginTop: 8, marginBottom: 16, lineHeight: 20 },
  error: { color: "#c44b3c", marginBottom: 12 },
  card: { borderWidth: 1, borderColor: "#243041", backgroundColor: "#151c24", borderRadius: 12, padding: 16, marginBottom: 12 },
  leg: { color: "#c44b3c", fontSize: 12, letterSpacing: 1, textTransform: "uppercase" },
  cardTitle: { color: "#e8eef4", fontWeight: "600", marginTop: 6 },
  cardBody: { color: "#8b9aab", marginTop: 8, lineHeight: 20 },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 12, alignItems: "center", marginTop: 12 },
  buttonText: { color: "white", fontWeight: "600" },
  link: { marginTop: 16 },
  linkText: { color: "#c44b3c", fontWeight: "600" },
});
