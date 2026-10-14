import { AccountRole, NoticeKind, canMarkNoticeRead, formatJobDate } from "@rariro/domain";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { StatusBadge } from "../lib/status-badge";
import { FieldShell, MoreLinks } from "../lib/field-nav";
import { ui } from "../lib/ui";
import { supabase } from "../lib/supabase";

type Item = {
  id: string;
  kind: string;
  title: string;
  body: string;
  invoice_id: string | null;
  read_at: string | null;
  created_at: string;
};

function localDay(stamp: string): string {
  const d = new Date(stamp);
  if (Number.isNaN(d.getTime())) return stamp.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

export default function NoticesScreen() {
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [userId, setUserId] = useState<string | null>(null);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      router.replace("/");
      return;
    }
    setUserId(session.session.user.id);
    const { data, error: qError } = await supabase
      .from("notices")
      .select("id, kind, title, body, invoice_id, read_at, created_at")
      .eq("user_id", session.session.user.id)
      .order("created_at", { ascending: false });
    if (qError) {
      setError(qError.message);
      return;
    }
    setError(null);
    setItems((data ?? []) as Item[]);
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function open(item: Item) {
    if (userId && canMarkNoticeRead({ id: userId, accountRole: AccountRole.Field }, { userId }) && !item.read_at) {
      await supabase.from("notices").update({ read_at: new Date().toISOString() }).eq("id", item.id);
    }
    if (!item.invoice_id) {
      await load();
      return;
    }
    const { data: invoice } = await supabase
      .from("invoices")
      .select("id, assignment_id")
      .eq("id", item.invoice_id)
      .maybeSingle();
    router.push(`/invoice/${invoice?.assignment_id ?? invoice?.id ?? item.invoice_id}`);
  }

  return (
    <FieldShell current="/notices">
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
      <Text style={ui.title}>Notices</Text>
      <Text style={ui.sub}>When Admin sends a report back or prints it, it lands here. Newest first. Tap one to open the report.</Text>
      {error ? <Text style={ui.error}>{error}</Text> : null}
      {items.length === 0 ? <Text style={ui.sub}>No notices yet.</Text> : null}
      {items.map((item) => (
        <Pressable key={item.id} style={[ui.card, item.read_at ? styles.cardRead : styles.cardUnread]} onPress={() => void open(item)}>
          <View style={ui.badgeRow}>
            <StatusBadge status={item.kind === NoticeKind.InvoiceExported ? "invoice_exported" : "invoice_returned"} />
            {item.read_at ? null : <StatusBadge status="unread" />}
          </View>
          <Text style={ui.kicker}>{formatJobDate(localDay(item.created_at))}</Text>
          <Text style={ui.cardTitle}>{item.title}</Text>
          <Text style={ui.cardBody}>{item.body}</Text>
        </Pressable>
      ))}
      <MoreLinks current="/notices" />
    </ScrollView>
    </FieldShell>
  );
}

const styles = StyleSheet.create({
  cardUnread: { borderColor: "#c44b3c" },
  cardRead: { borderColor: "#243041" },
});
