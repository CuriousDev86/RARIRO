import {
  AssignmentStatus,
  InvoiceStatus,
  PAST_JOB_ASSIGNMENT_STATUSES,
  formatJobDate,
  groupFieldPastJobs,
  invoiceBadgeStatus,
} from "@rariro/domain";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { InvoiceStatusBadge, StatusBadge } from "../lib/status-badge";
import { FieldShell } from "../lib/field-nav";
import { colors, ui } from "../lib/ui";
import { supabase } from "../lib/supabase";

type Row = {
  id: string;
  openId: string;
  shiftId: string | null;
  trip_role: string;
  status: string;
  invoiceStatus: string | null;
  jobDate: string | null;
  leg: number;
  reference: string;
  route: string | null;
  custom: boolean;
};

type ShiftLegRow = {
  shift_id: string;
  job_date: string | null;
  leg: number;
  reference: string;
};

function PastJobCard({ row, nested }: { row: Row; nested?: boolean }) {
  return (
    <View
      style={
        nested
          ? [ui.card, { marginTop: 12, marginBottom: 0, padding: 16, backgroundColor: colors.bg }]
          : ui.card
      }
    >
      <View style={ui.badgeRow}>
        <StatusBadge status={row.status} />
        {row.invoiceStatus ? <InvoiceStatusBadge status={row.invoiceStatus} /> : null}
      </View>
      <Text style={ui.kicker}>
        {formatJobDate(row.jobDate)} · Leg {row.leg || "—"}
      </Text>
      <Text style={ui.cardTitle}>{row.reference}</Text>
      <Text style={ui.cardBody}>
        {row.trip_role === "driver" ? "Driver" : "Passenger"} · {row.route ?? "No route"}
      </Text>
      {row.custom || row.status === AssignmentStatus.Completed ? (
        <Link href={`/invoice/${row.openId}`} asChild>
          <Pressable style={ui.button}>
            <Text style={ui.buttonText}>
              {row.invoiceStatus === "returned" || row.invoiceStatus === "draft" || row.invoiceStatus === "ready"
                ? "Open report" : "View report"}
            </Text>
          </Pressable>
        </Link>
      ) : (
        <Text style={ui.cardBody}>This job was dropped. It did not complete.</Text>
      )}
    </View>
  );
}

export default function HistoryScreen() {
  const [rows, setRows] = useState<Row[]>([]);
  const [shiftLegs, setShiftLegs] = useState<ShiftLegRow[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [openShifts, setOpenShifts] = useState<Record<string, boolean>>({});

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
      .in("status", [...PAST_JOB_ASSIGNMENT_STATUSES, AssignmentStatus.Live, AssignmentStatus.Accepted]);
    if (qError) {
      setError(qError.message);
      return;
    }
    const fetched = data ?? [];
    const tripIds = [...new Set(fetched.map((r) => r.trip_id))];
    const { data: trips, error: tError } = tripIds.length
      ? await supabase
          .from("trips")
          .select("id, shift_id, reference, leg, route, job_date, status")
          .in("id", tripIds)
      : {
          data: [] as {
            id: string;
            shift_id: string;
            reference: string;
            leg: number;
            route: string | null;
            job_date: string | null;
            status: string;
          }[],
          error: null,
        };
    if (tError) {
      setError(tError.message);
      return;
    }
    const tripById = Object.fromEntries((trips ?? []).map((t) => [t.id, t]));
    const list = fetched.filter(
      (r) =>
        PAST_JOB_ASSIGNMENT_STATUSES.includes(r.status as (typeof PAST_JOB_ASSIGNMENT_STATUSES)[number]) ||
        tripById[r.trip_id]?.status === "closed",
    );
    const ids = list.map((r) => r.id);
    const { data: invoices } = ids.length
      ? await supabase.from("invoices").select("assignment_id, status, ready_at").eq("owner_id", session.session.user.id).in("assignment_id", ids)
      : { data: [] as { assignment_id: string; status: string; ready_at: string | null }[] };
    const invoiceByAsg = Object.fromEntries(
      (invoices ?? []).map((i) => [i.assignment_id, invoiceBadgeStatus(i.status, i.ready_at)]),
    );
    const { data: customs } = await supabase
      .from("invoices")
      .select("id, owner_role, origin, status, job_date, trip_leg, trip_reference, route")
      .eq("owner_id", session.session.user.id)
      .is("assignment_id", null)
      .in("status", [InvoiceStatus.InReview, InvoiceStatus.Accepted, InvoiceStatus.Exported]);
    const tripRows: Row[] = list.map((r) => {
      const trip = tripById[r.trip_id];
      return {
        id: r.id,
        openId: r.id,
        shiftId: trip?.shift_id ?? null,
        trip_role: r.trip_role,
        status: PAST_JOB_ASSIGNMENT_STATUSES.includes(r.status as (typeof PAST_JOB_ASSIGNMENT_STATUSES)[number])
          ? r.status
          : AssignmentStatus.Completed,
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
      shiftId: null,
      trip_role: i.owner_role,
      status: i.origin === "admin" ? "admin_invoice" : "custom",
      invoiceStatus: i.status,
      jobDate: i.job_date,
      leg: i.trip_leg ?? 0,
      reference: i.trip_reference ?? "Custom",
      route: i.route,
      custom: true,
    }));
    const nextRows = [...tripRows, ...customRows];
    const shiftIds = [...new Set(tripRows.map((r) => r.shiftId).filter((id): id is string => Boolean(id)))];
    const { data: summaries } = shiftIds.length
      ? await supabase.rpc("shifts_leg_summaries", { p_shift_ids: shiftIds })
      : { data: [] as ShiftLegRow[] };
    setShiftLegs(
      ((summaries ?? []) as ShiftLegRow[]).map((s) => ({
        shift_id: s.shift_id,
        job_date: s.job_date,
        leg: Number(s.leg),
        reference: s.reference,
      })),
    );
    setRows(nextRows);
    setError(null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  const groups = groupFieldPastJobs(
    rows,
    shiftLegs.map((leg) => ({
      shiftId: leg.shift_id,
      jobDate: leg.job_date,
      leg: leg.leg,
      reference: leg.reference,
    })),
  );

  return (
    <FieldShell current="/history">
    <ScrollView
      style={ui.wrap}
      contentContainerStyle={{ paddingBottom: 24 }}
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
      <Text style={ui.title}>Past jobs</Text>
      <Text style={ui.sub}>
        Finished duty grouped by shift: first-leg date through last, titled with the first-leg reference. Newest first.
        Open a shift to pick a report. When Admin prints your report it shows as Exported.
      </Text>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {groups.length === 0 ? <Text style={ui.sub}>No past jobs yet. Live work is on Your trips.</Text> : null}
      {groups.map((group) => {
        if (!group.multiLeg) {
          const row = group.jobs[0];
          return row ? <PastJobCard key={row.id} row={row} /> : null;
        }
        const open = openShifts[group.key] === true;
        return (
          <View key={group.key} style={ui.card}>
            <Text style={ui.kicker}>Shift</Text>
            <Text style={ui.cardTitle}>{group.label}</Text>
            <Text style={ui.cardBody}>
              Your reports on this duty, first leg to last
              {group.jobs.length < group.shiftLegCount ? " — only the legs you were on" : ""}.
            </Text>
            <Pressable
              style={ui.secondary}
              onPress={() => setOpenShifts((current) => ({ ...current, [group.key]: !open }))}
            >
              <Text style={ui.secondaryText}>{open ? "Hide legs" : "Show legs"}</Text>
            </Pressable>
            {open
              ? group.jobs.map((row) => <PastJobCard key={row.id} row={row} nested />)
              : null}
          </View>
        );
      })}
    </ScrollView>
    </FieldShell>
  );
}
