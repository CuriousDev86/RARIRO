import { APP_NAME } from "@rariro/domain";
import { Link } from "expo-router";
import { Pressable, StyleSheet, Text, View } from "react-native";

export default function HomeScreen() {
  return (
    <View style={styles.wrap}>
      <Text style={styles.kicker}>{APP_NAME}</Text>
      <Text style={styles.title}>Your invoices</Text>
      <Text style={styles.sub}>
        Create as many invoices as you need, one by one. Only you can edit yours. Submit sends it to admin
        review.
      </Text>
      <View style={styles.card}>
        <Text style={styles.cardTitle}>Working</Text>
        <Text style={styles.cardBody}>Draft, In review, Returned, Accepted (waiting to export).</Text>
      </View>
      <Link href="/history" asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Export history</Text>
        </Pressable>
      </Link>
      <Link href="/settings" asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Settings</Text>
        </Pressable>
      </Link>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  kicker: { color: "#c44b3c", letterSpacing: 3, fontSize: 12, marginTop: 48 },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 12 },
  sub: { color: "#8b9aab", marginTop: 8, marginBottom: 24, lineHeight: 20 },
  card: { borderWidth: 1, borderColor: "#243041", backgroundColor: "#151c24", borderRadius: 12, padding: 16 },
  cardTitle: { color: "#e8eef4", fontWeight: "600" },
  cardBody: { color: "#8b9aab", marginTop: 8, lineHeight: 20 },
  link: { marginTop: 20 },
  linkText: { color: "#c44b3c", fontWeight: "600" },
});
