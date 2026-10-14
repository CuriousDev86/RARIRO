import {
  AccountRole,
  AssignmentStatus,
  InvoiceStatus,
  canDismissBacklogInvoice,
  compareJobThenLeg,
  formatJobDate,
  invoiceBadgeStatus,
} from "@rariro/domain";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Alert, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { InvoiceStatusBadge, StatusBadge } from "../lib/status-badge";
import { FieldShell } from "../lib/field-nav";
import { ui } from "../lib/ui";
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
  readyAt: string | null;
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
      .select("id, assignment_id, trip_reference, route, job_date, trip_leg, title, return_reason, status, ready_at, backlog_dismissed_at")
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
          readyAt: i.ready_at,
        }))
        .sort((a, b) => compareJobThenLeg({ jobDate: a.jobDate, leg: a.leg }, { jobDate: b.jobDate, leg: b.leg })),
    );
    setError(null);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  function dismiss(item: Item) {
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
              const { data: session } = await supabase.auth.getSession();
              const uid = session.session?.user.id;
              if (
                !uid ||
                !canDismissBacklogInvoice({
                  actor: { id: uid, accountRole: AccountRole.Field },
                  invoice: { ownerId: uid, status: item.status as InvoiceStatus },
                  assignmentStatus: item.assignmentStatus,
                  dismissed: false,
                })
              ) {
                setError("This report cannot be dismissed.");
                return;
              }
              const { error: dError } = await supabase
                .from("invoices")
                .update({ backlog_dismissed_at: new Date().toISOString() })
                .eq("id", item.invoiceId);
              if (dError) setError(dError.message);
              else await load();
            })();
          },
        },
      ],
    );
  }

  return (
    <FieldShell current="/backlog">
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
      <Text style={ui.title}>Unsent reports</Text>
      <Text style={ui.sub}>
        Reports still to finish after a job is no longer live, plus extra reports you started yourself. Open one, fill
        it, then send for review. Oldest first.
      </Text>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {items.length === 0 ? <Text style={ui.sub}>Nothing waiting. New jobs appear on Your trips.</Text> : null}
      {items.map((item) => (
        <View key={item.invoiceId} style={ui.card}>
          <View style={ui.badgeRow}>
            <StatusBadge status={item.assignmentStatus} />
            <InvoiceStatusBadge status={invoiceBadgeStatus(item.status, item.readyAt)} />
          </View>
          <Text style={ui.kicker}>
            {formatJobDate(item.jobDate)} · Leg {item.leg || "—"}
          </Text>
          <Text style={ui.cardTitle}>{item.title || item.reference}</Text>
          <Text style={ui.cardBody}>{item.route ?? "No route"}</Text>
          {item.returnReason ? <Text style={[ui.cardBody, { color: "#f0a090" }]}>{item.returnReason}</Text> : null}
          <Link href={`/invoice/${item.openId}`} asChild>
            <Pressable style={ui.button}>
              <Text style={ui.buttonText}>Open report</Text>
            </Pressable>
          </Link>
          {item.readyAt ? null : (
            <Pressable style={ui.secondary} onPress={() => dismiss(item)}>
              <Text style={ui.secondaryText}>Dismiss</Text>
            </Pressable>
          )}
        </View>
      ))}
      <Link href="/custom" asChild>
        <Pressable style={ui.button}>
          <Text style={ui.buttonText}>Start an extra report</Text>
        </Pressable>
      </Link>
    </ScrollView>
    </FieldShell>
  );
}

