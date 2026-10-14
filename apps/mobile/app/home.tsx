import {
  AssignmentStatus,
  LiveOrigin,
  compareJobThenLeg,
  formatJobDate,
  invoiceBadgeStatus,
  tripCrewReadyToStart,
} from "@rariro/domain";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { ensureDraftInvoice } from "../lib/ensure-draft-invoice";
import { InvoiceStatusBadge, StatusBadge } from "../lib/status-badge";
import { FieldShell } from "../lib/field-nav";
import { ui } from "../lib/ui";
import { supabase } from "../lib/supabase";
import { countUnreadNotices } from "../lib/unread-notices";

type Row = {
  id: string;
  trip_id: string;
  trip_role: string;
  status: string;
  car_id: string;
  invoiceStatus: string | null;
  liveOrigin: string | null;
  crewReady: boolean;
  previousReady: boolean;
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
  const [fullName, setFullName] = useState<string | null>(null);
  const [phone, setPhone] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      router.replace("/");
      return;
    }
    const uid = session.session.user.id;
    const { data: profile } = await supabase.from("profiles").select("full_name, phone").eq("id", uid).maybeSingle();
    setFullName(profile?.full_name?.trim() || null);
    setPhone(profile?.phone?.trim() || null);
    const { data, error: qError } = await supabase
      .from("assignments")
      .select("id, trip_id, trip_role, status, car_id, live_origin")
      .eq("user_id", uid)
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
      ? await supabase.from("invoices").select("assignment_id, status, ready_at").eq("owner_id", session.session.user.id).in("assignment_id", ids)
      : { data: [] as { assignment_id: string; status: string; ready_at: string | null }[] };
    let invoiceByAsg = Object.fromEntries(
      (invoices ?? []).map((i) => [i.assignment_id, invoiceBadgeStatus(i.status, i.ready_at)]),
    );
    setUnreadNotices(await countUnreadNotices(uid));
    const tripCrewIds = [...new Set(list.map((r) => r.trip_id))];
    const { data: crew } = tripCrewIds.length
      ? await supabase.from("assignments").select("id, trip_id, car_id, status").in("trip_id", tripCrewIds)
      : { data: [] as { id: string; trip_id: string; car_id: string; status: string }[] };
    const crewMapped = (crew ?? []).map((c) => ({
      tripId: c.trip_id,
      carId: c.car_id,
      status: c.status as (typeof AssignmentStatus)[keyof typeof AssignmentStatus],
    }));
    const previousByTrip: Record<string, boolean> = {};
    await Promise.all(
      tripIds.map(async (tripId) => {
        const { data, error: prevError } = await supabase.rpc("shift_previous_legs_done", { p_trip_id: tripId });
        previousByTrip[tripId] = prevError ? tripById[tripId]?.leg === 1 : data === true;
      }),
    );
    for (const r of list) {
      if (r.status === AssignmentStatus.Live && !invoiceByAsg[r.id]) {
        const draft = await ensureDraftInvoice(r.id, uid);
        if (!("error" in draft)) invoiceByAsg = { ...invoiceByAsg, [r.id]: "draft" };
      }
    }
    setRows(
      list
        .filter((r) => tripById[r.trip_id]?.status !== "closed")
        .map((r) => ({
          id: r.id,
          trip_id: r.trip_id,
          trip_role: r.trip_role,
          status: r.status,
          car_id: r.car_id,
          invoiceStatus: invoiceByAsg[r.id] ?? null,
          liveOrigin: r.live_origin ?? LiveOrigin.Self,
          crewReady: tripCrewReadyToStart(r.trip_id, crewMapped),
          previousReady: previousByTrip[r.trip_id] ?? (tripById[r.trip_id]?.leg === 1),
          trips: tripById[r.trip_id] ?? null,
        }))
        .sort((a, b) => {
          const byLive = rank(a.status) - rank(b.status);
          if (byLive !== 0) return byLive;
          return compareJobThenLeg(
            { jobDate: a.trips?.job_date, leg: a.trips?.leg },
            { jobDate: b.trips?.job_date, leg: b.trips?.leg },
          );
        }),
    );
    setError(null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
      let cancelled = false;
      let channel: ReturnType<typeof supabase.channel> | null = null;
      void supabase.auth.getSession().then(({ data }) => {
        const uid = data.session?.user.id;
        if (!uid || cancelled) return;
        // No user filter: row-level security already limits this to my trips, so a crewmate accepting refreshes too.
        channel = supabase
          .channel(`assignments-${uid}`)
          .on("postgres_changes", { event: "*", schema: "public", table: "assignments" }, () => {
            void load();
          })
          .subscribe();
      });
      return () => {
        cancelled = true;
        if (channel) void supabase.removeChannel(channel);
      };
    }, [load]),
  );

  const [busyId, setBusyId] = useState<string | null>(null);
  async function guarded(id: string, action: () => Promise<void>) {
    if (busyId) return;
    setBusyId(id);
    try {
      await action();
    } finally {
      setBusyId(null);
    }
  }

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
    const { data: started, error: uError } = await supabase
      .from("assignments")
      .update({ status: AssignmentStatus.Live })
      .eq("id", id)
      .eq("status", AssignmentStatus.Accepted)
      .select("id");
    if (uError) {
      setError(uError.message);
      return;
    }
    if (!started?.length) {
      await load();
      return;
    }
    if (session.session) {
      const draft = await ensureDraftInvoice(id, session.session.user.id);
      if ("error" in draft) {
        await load();
        setError(draft.error);
        return;
      }
    }
    router.push(`/invoice/${id}`);
  }

  function confirmForfeit(id: string) {
    Alert.alert("Drop this job?", "Only you leave. The rest of the trip stays live.", [
      { text: "Go back" },
      { text: "Drop this job", style: "destructive", onPress: () => void guarded(id, () => forfeit(id)) },
    ]);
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

  function confirmCompleteJob(id: string) {
    Alert.alert(
      "Complete this trip?",
      "This ends the trip for everyone still Live on both cars. You cannot undo it. Unsent reports stay under Unsent reports.",
      [
        { text: "Not yet", style: "cancel" },
        { text: "Yes, complete trip", style: "destructive", onPress: () => void guarded(id, () => completeJob(id)) },
      ],
    );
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
    <FieldShell current="/home">
    <ScrollView
      style={ui.wrap}
      contentContainerStyle={{ paddingBottom: 24 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#c44b3c" />}
    >
      {fullName ? <Text style={styles.hello}>Hey, {fullName}</Text> : <Text style={styles.hello}>Hey</Text>}
      {phone ? <Text style={styles.phone}>{phone}</Text> : null}
      <Text style={styles.sectionTitle}>Your trips</Text>
      <Text style={ui.sub}>
        Accept each job. One transit report per leg: the pair in a car moves together. If both are on the next
        sequential leg, this report stops at Finish task; if either is not, both travel back to base. Start Leg 1 first;
        later legs wait until that trip is completed. Anyone can Start once everyone has accepted — both cars go live.
        Complete ends the whole trip.
      </Text>
      {unreadNotices > 0 ? (
        <Pressable style={styles.noticeBanner} onPress={() => router.push("/notices")}>
          <Text style={styles.noticeTitle}>
            {unreadNotices === 1 ? "1 unread notice" : `${unreadNotices} unread notices`}
          </Text>
          <Text style={styles.noticeBody}>Admin returned or printed a report. Open Notices.</Text>
        </Pressable>
      ) : null}
      {crewLive ? (
        <Pressable style={styles.banner} onPress={() => router.push(`/invoice/${crewLive.id}`)}>
          <Text style={styles.bannerTitle}>This trip is live</Text>
          <Text style={styles.bannerBody}>
            {formatJobDate(crewLive.trips?.job_date)} · {crewLive.trips?.reference ?? "Trip"} — someone started, both
            cars are live. Open your report.
          </Text>
        </Pressable>
      ) : null}
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {rows.length === 0 ? <Text style={ui.sub}>No jobs yet. Admin creates trips on the website.</Text> : null}
      {rows.map((row) => {
        const trip = Array.isArray(row.trips) ? row.trips[0] : row.trips;
        return (
          <View key={row.id} style={ui.card}>
            <View style={ui.badgeRow}>
              <StatusBadge status={row.status} />
              {row.invoiceStatus ? <InvoiceStatusBadge status={row.invoiceStatus} /> : null}
            </View>
            <Text style={ui.kicker}>
              {formatJobDate(trip?.job_date)} · Leg {trip?.leg ?? "—"}
            </Text>
            <Text style={ui.cardTitle}>{trip?.reference ?? "Trip"}</Text>
            <Text style={ui.cardBody}>
              {row.trip_role === "driver" ? "Driver" : "Passenger"} · {trip?.route ?? "No route"}
            </Text>
            {row.status === AssignmentStatus.PendingAccept ? (
              <Pressable
                style={[ui.button, busyId ? ui.buttonMuted : null]}
                disabled={busyId != null}
                onPress={() => void guarded(row.id, () => accept(row.id))}
              >
                <Text style={ui.buttonText}>{busyId === row.id ? "Accepting…" : "Accept trip"}</Text>
              </Pressable>
            ) : null}
            {row.status === AssignmentStatus.Accepted ? (
              <Pressable
                style={[ui.button, busyId || hasLive || !row.crewReady || !row.previousReady ? ui.buttonMuted : null]}
                onPress={() => void guarded(row.id, () => start(row.id))}
                disabled={busyId != null || hasLive || !row.crewReady || !row.previousReady}
              >
                <Text style={ui.buttonText}>
                  {hasLive
                    ? "Start after live trip ends"
                    : !row.previousReady
                      ? "Waiting for previous leg to finish"
                      : row.crewReady
                        ? "Start trip (both cars)"
                        : "Waiting for everyone on this trip to accept"}
                </Text>
              </Pressable>
            ) : null}
            {row.status === AssignmentStatus.Live ? (
              <>
                <Link href={`/invoice/${row.id}`} asChild>
                  <Pressable style={ui.button}>
                    <Text style={ui.buttonText}>
                      {row.invoiceStatus === "returned" ? "Update returned report" : "Open transit report"}
                    </Text>
                  </Pressable>
                </Link>
                <Pressable style={ui.button} disabled={busyId != null} onPress={() => confirmCompleteJob(row.id)}>
                  <Text style={ui.buttonText}>Complete trip</Text>
                </Pressable>
                <Pressable style={ui.secondary} disabled={busyId != null} onPress={() => confirmForfeit(row.id)}>
                  <Text style={ui.secondaryText}>Drop this job</Text>
                </Pressable>
              </>
            ) : null}
          </View>
        );
      })}
    </ScrollView>
    </FieldShell>
  );
}

const styles = StyleSheet.create({
  hello: { color: "#e8eef4", fontSize: 24, fontWeight: "600", marginTop: 48 },
  phone: { color: "#8b9aab", fontSize: 15, marginTop: 4 },
  sectionTitle: { color: "#e8eef4", fontSize: 20, fontWeight: "600", marginTop: 28 },
  banner: {
    borderWidth: 1,
    borderColor: "#2a5a40",
    backgroundColor: "#173322",
    borderRadius: 12,
    padding: 20,
    marginBottom: 16,
  },
  bannerTitle: { color: "#7dcca0", fontWeight: "700", fontSize: 15 },
  bannerBody: { color: "#c5e6d2", marginTop: 6, lineHeight: 20 },
  noticeBanner: {
    borderWidth: 1,
    borderColor: "#c44b3c",
    backgroundColor: "#3a1c18",
    borderRadius: 12,
    padding: 20,
    marginBottom: 16,
  },
  noticeTitle: { color: "#f0a090", fontWeight: "700", fontSize: 15 },
  noticeBody: { color: "#f0a090", marginTop: 6, lineHeight: 20 },
});
