import { AssignmentStatus, LiveOrigin, carCrewReadyToStart, compareJobThenLeg, formatJobDate } from "@rariro/domain";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { ensureDraftInvoice } from "../lib/ensure-draft-invoice";
import { InvoiceStatusBadge, StatusBadge } from "../lib/status-badge";
import { supabase } from "../lib/supabase";

type Row = {
  id: string;
  trip_id: string;
  trip_role: string;
  status: string;
  car_id: string;
  invoiceStatus: string | null;
  liveOrigin: string | null;
  crewReady: boolean;
  trips: {
    id: string;
    reference: string;
    leg: number;
    route: string | null;
    job_date: string | null;
    status: string;
  } | null;
};

function rank(status: string) {
  if (status === AssignmentStatus.Live) return 0;
  if (status === AssignmentStatus.PendingAccept) return 1;
  if (status === AssignmentStatus.Accepted) return 2;
  return 3;
}

export default function HomeScreen() {
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [unreadNotices, setUnreadNotices] = useState(0);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      router.replace("/");
      return;
    }
    const { data, error: qError } = await supabase
      .from("assignments")
      .select("id, trip_id, trip_role, status, car_id, live_origin")
      .eq("user_id", session.session.user.id)
      .in("status", [AssignmentStatus.PendingAccept, AssignmentStatus.Accepted, AssignmentStatus.Live]);
    if (qError) {
      setError(qError.message);
      return;
    }
    const list = data ?? [];
    const tripIds = [...new Set(list.map((r) => r.trip_id))];
    type TripMini = NonNullable<Row["trips"]>;
    const tripQuery = tripIds.length
      ? await supabase.from("trips").select("id, reference, leg, route, job_date, status").in("id", tripIds)
      : { data: [] as TripMini[], error: null };
    if (tripQuery.error) {
      setError(tripQuery.error.message);
      return;
    }
    const tripRows = tripQuery.data;
    const tripById = Object.fromEntries((tripRows ?? []).map((t) => [t.id, t]));
    const ids = list.map((r) => r.id);
    const { data: invoices } = ids.length
      ? await supabase.from("invoices").select("assignment_id, status").eq("owner_id", session.session.user.id).in("assignment_id", ids)
      : { data: [] as { assignment_id: string; status: string }[] };
    let invoiceByAsg = Object.fromEntries((invoices ?? []).map((i) => [i.assignment_id, i.status]));
    const uid = session.session.user.id;
    const unread = await supabase.from("notices").select("id", { count: "exact", head: true }).eq("user_id", uid).is("read_at", null);
    setUnreadNotices(unread.error ? 0 : unread.count ?? 0);
    const carIds = [...new Set(list.map((r) => r.car_id))];
    const { data: crew } = carIds.length
      ? await supabase.from("assignments").select("id, trip_id, car_id, status").in("car_id", carIds)
      : { data: [] as { id: string; trip_id: string; car_id: string; status: string }[] };
    const crewMapped = (crew ?? []).map((c) => ({
      tripId: c.trip_id,
      carId: c.car_id,
      status: c.status as (typeof AssignmentStatus)[keyof typeof AssignmentStatus],
    }));
    for (const r of list) {
      if (r.status === AssignmentStatus.Live && !invoiceByAsg[r.id]) {
        const draft = await ensureDraftInvoice(r.id, uid);
        if (!("error" in draft)) invoiceByAsg = { ...invoiceByAsg, [r.id]: "draft" };
      }
    }
    setRows(
      list
        .map((r) => ({
          id: r.id,
          trip_id: r.trip_id,
          trip_role: r.trip_role,
          status: r.status,
          car_id: r.car_id,
          invoiceStatus: invoiceByAsg[r.id] ?? null,
          liveOrigin: r.live_origin ?? LiveOrigin.Self,
          crewReady: carCrewReadyToStart({ tripId: r.trip_id, carId: r.car_id }, crewMapped),
          trips: tripById[r.trip_id] ?? null,
        }))
        .sort((a, b) => {
          const byDateLeg = compareJobThenLeg(
            { jobDate: a.trips?.job_date, leg: a.trips?.leg },
            { jobDate: b.trips?.job_date, leg: b.trips?.leg },
          );
          if (byDateLeg !== 0) return byDateLeg;
          return rank(a.status) - rank(b.status);
        }),
    );
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      let channel: ReturnType<typeof supabase.channel> | null = null;
      void supabase.auth.getSession().then(({ data }) => {
        const uid = data.session?.user.id;
        if (!uid) return;
        channel = supabase
          .channel(`assignments-${uid}`)
          .on(
            "postgres_changes",
            { event: "*", schema: "public", table: "assignments", filter: `user_id=eq.${uid}` },
            () => {
              void load();
            },
          )
          .subscribe();
      });
      return () => {
        if (channel) void supabase.removeChannel(channel);
      };
    }, [load]),
  );

  async function onRefresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  const hasLive = useMemo(() => rows.some((r) => r.status === AssignmentStatus.Live), [rows]);
  const crewLive = useMemo(
    () => rows.find((r) => r.status === AssignmentStatus.Live && r.liveOrigin === LiveOrigin.Crew),
    [rows],
  );

  async function accept(id: string) {
    setError(null);
    const { error: uError } = await supabase
      .from("assignments")
      .update({ status: AssignmentStatus.Accepted })
      .eq("id", id)
      .eq("status", AssignmentStatus.PendingAccept);
    if (uError) setError(uError.message);
    else await load();
  }

  async function start(id: string) {
    setError(null);
    const { data: session } = await supabase.auth.getSession();
    const { error: uError } = await supabase
      .from("assignments")
      .update({ status: AssignmentStatus.Live })
      .eq("id", id)
      .eq("status", AssignmentStatus.Accepted);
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

  async function forfeit(id: string) {
    setError(null);
    const { error: uError } = await supabase
      .from("assignments")
      .update({ status: AssignmentStatus.Forfeited })
      .eq("id", id)
      .eq("status", AssignmentStatus.Live);
    if (uError) setError(uError.message);
    else await load();
  }

  async function completeJob(id: string) {
    setError(null);
    const { error: uError } = await supabase
      .from("assignments")
      .update({ status: AssignmentStatus.Completed })
      .eq("id", id)
      .eq("status", AssignmentStatus.Live);
    if (uError) setError(uError.message);
    else await load();
  }

  return (
    <ScrollView
      style={styles.wrap}
      contentContainerStyle={{ paddingBottom: 40 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#c44b3c" />}
    >
      <Text style={styles.title}>Your trips</Text>
      <Text style={styles.sub}>
        Both people in the car must accept before anyone can start. Either of you can start, forfeit, or
        complete — that ends the job for both. Unsent reports go to Invoice backlog.
      </Text>
      {unreadNotices > 0 ? (
        <Pressable style={styles.noticeBanner} onPress={() => router.push("/notices")}>
          <Text style={styles.noticeTitle}>
            {unreadNotices === 1 ? "1 unread notice" : `${unreadNotices} unread notices`}
          </Text>
          <Text style={styles.noticeBody}>Admin returned or exported a report. Open notices.</Text>
        </Pressable>
      ) : null}
      {crewLive ? (
        <Pressable style={styles.banner} onPress={() => router.push(`/invoice/${crewLive.id}`)}>
          <Text style={styles.bannerTitle}>Your crew started this job</Text>
          <Text style={styles.bannerBody}>
            {formatJobDate(crewLive.trips?.job_date)} · {crewLive.trips?.reference ?? "Trip"} is Live. Open your
            transit report.
          </Text>
        </Pressable>
      ) : null}
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {rows.length === 0 ? <Text style={styles.sub}>No assignments yet.</Text> : null}
      {rows.map((row) => {
        const trip = Array.isArray(row.trips) ? row.trips[0] : row.trips;
        return (
          <View key={row.id} style={styles.card}>
            <View style={styles.badgeRow}>
              <StatusBadge status={row.status} />
              {row.invoiceStatus ? <InvoiceStatusBadge status={row.invoiceStatus} /> : null}
            </View>
            <Text style={styles.leg}>
              {formatJobDate(trip?.job_date)} · Leg {trip?.leg ?? "—"}
            </Text>
            <Text style={styles.cardTitle}>{trip?.reference ?? "Trip"}</Text>
            <Text style={styles.cardBody}>
              {row.trip_role} · {trip?.route ?? "No route"}
            </Text>
            {row.status === AssignmentStatus.PendingAccept ? (
              <Pressable style={styles.button} onPress={() => accept(row.id)}>
                <Text style={styles.buttonText}>Accept trip</Text>
              </Pressable>
            ) : null}
            {row.status === AssignmentStatus.Accepted ? (
              <Pressable
                style={[styles.button, hasLive || !row.crewReady ? styles.buttonMuted : null]}
                onPress={() => start(row.id)}
                disabled={hasLive || !row.crewReady}
              >
                <Text style={styles.buttonText}>
                  {hasLive
                    ? "Start after live trip ends"
                    : row.crewReady
                      ? "Start trip"
                      : "Waiting for crew to accept"}
                </Text>
              </Pressable>
            ) : null}
            {row.status === AssignmentStatus.Live ? (
              <>
                <Link href={`/invoice/${row.id}`} asChild>
                  <Pressable style={styles.button}>
                    <Text style={styles.buttonText}>
                      {row.invoiceStatus === "returned" ? "Update returned report" : "Open transit report"}
                    </Text>
                  </Pressable>
                </Link>
                <Pressable style={styles.button} onPress={() => completeJob(row.id)}>
                  <Text style={styles.buttonText}>Complete job</Text>
                </Pressable>
                <Pressable style={styles.secondary} onPress={() => forfeit(row.id)}>
                  <Text style={styles.secondaryText}>Forfeit live trip</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        );
      })}
      <Link href="/notices" asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Notices</Text>
        </Pressable>
      </Link>
      <Link href="/backlog" replace asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Invoice backlog</Text>
        </Pressable>
      </Link>
      <Link href="/custom" asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Custom invoice</Text>
        </Pressable>
      </Link>
      <Link href="/history" replace asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Trip history</Text>
        </Pressable>
      </Link>
      <Link href="/profile" replace asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Profile</Text>
        </Pressable>
      </Link>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 48 },
  sub: { color: "#8b9aab", marginTop: 8, marginBottom: 16, lineHeight: 20 },
  banner: {
    borderWidth: 1,
    borderColor: "#2a5a40",
    backgroundColor: "#173322",
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  bannerTitle: { color: "#7dcca0", fontWeight: "700", fontSize: 15 },
  bannerBody: { color: "#c5e6d2", marginTop: 6, lineHeight: 20 },
  noticeBanner: {
    borderWidth: 1,
    borderColor: "#c44b3c",
    backgroundColor: "#3a1c18",
    borderRadius: 12,
    padding: 14,
    marginBottom: 16,
  },
  noticeTitle: { color: "#f0a090", fontWeight: "700", fontSize: 15 },
  noticeBody: { color: "#f0a090", marginTop: 6, lineHeight: 20 },
  error: { color: "#c44b3c", marginBottom: 12 },
  card: { borderWidth: 1, borderColor: "#243041", backgroundColor: "#151c24", borderRadius: 12, padding: 16, marginBottom: 12 },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  leg: { color: "#8b9aab", fontSize: 12, letterSpacing: 1, textTransform: "uppercase", marginTop: 4 },
  cardTitle: { color: "#e8eef4", fontWeight: "600", marginTop: 6 },
  cardBody: { color: "#8b9aab", marginTop: 8, lineHeight: 20 },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 12, alignItems: "center", marginTop: 12 },
  buttonMuted: { opacity: 0.45 },
  buttonText: { color: "white", fontWeight: "600" },
  secondary: { borderWidth: 1, borderColor: "#243041", borderRadius: 10, padding: 12, alignItems: "center", marginTop: 8 },
  secondaryText: { color: "#e8eef4", fontWeight: "600" },
  link: { marginTop: 16 },
  linkText: { color: "#c44b3c", fontWeight: "600" },
});
