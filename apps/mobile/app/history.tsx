import { Link } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

export default function HistoryScreen() {
  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>Export history</Text>
      <Text style={styles.sub}>
        Only invoices that were actually exported appear here — including force-exported admin invoices in your
        name. Accepted but not yet exported stays in your working list. You never see anyone else&apos;s history.
      </Text>
      <Link href="/home" replace asChild>
        <Pressable>
          <Text style={styles.link}>Your trips</Text>
        </Pressable>
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 48 },
  sub: { color: "#8b9aab", marginTop: 12, lineHeight: 22 },
  link: { color: "#8b9aab", marginTop: 24 },
});
