import { StyleSheet, Text, View } from "react-native";

export default function SettingsScreen() {
  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>Settings</Text>
      <Text style={styles.sub}>
        Change your password here whenever you want. The first-login prompt is optional and can be skipped.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 48 },
  sub: { color: "#8b9aab", marginTop: 12, lineHeight: 22 },
});
