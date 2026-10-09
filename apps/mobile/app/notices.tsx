import { AccountRole, NoticeKind, canMarkNoticeRead, formatJobDate } from "@rariro/domain";
import { Link, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { StatusBadge } from "../lib/status-badge";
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
      <Text style={styles.title}>Notices</Text>
      <Text style={styles.sub}>When admin returns a report or exports it, it lands here. Newest first.</Text>
      {error ? <Text style={styles.error}>{error}</Text> : null}
      {items.length === 0 ? <Text style={styles.sub}>No notices yet.</Text> : null}
      {items.map((item) => (
        <Pressable key={item.id} style={[styles.card, item.read_at ? styles.cardRead : null]} onPress={() => void open(item)}>
          <View style={styles.badgeRow}>
            <StatusBadge status={item.kind === NoticeKind.InvoiceExported ? "invoice_exported" : "invoice_returned"} />
            {item.read_at ? null : <StatusBadge status="unread" />}
          </View>
          <Text style={styles.leg}>{formatJobDate(item.created_at.slice(0, 10))}</Text>
          <Text style={styles.cardTitle}>{item.title}</Text>
          <Text style={styles.cardBody}>{item.body}</Text>
        </Pressable>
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
  card: { borderWidth: 1, borderColor: "#c44b3c", backgroundColor: "#151c24", borderRadius: 12, padding: 16, marginBottom: 12 },
  cardRead: { borderColor: "#243041" },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
  leg: { color: "#8b9aab", fontSize: 12, letterSpacing: 1, textTransform: "uppercase", marginTop: 4 },
  cardTitle: { color: "#e8eef4", fontWeight: "600", marginTop: 6 },
  cardBody: { color: "#8b9aab", marginTop: 8, lineHeight: 20 },
  link: { marginTop: 16 },
  linkText: { color: "#c44b3c", fontWeight: "600" },
});
