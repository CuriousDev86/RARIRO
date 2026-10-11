import { StyleSheet } from "react-native";

/** Same tokens as the admin web app (`globals.css`). */
export const colors = {
  bg: "#0c1117",
  panel: "#151c24",
  line: "#243041",
  text: "#e8eef4",
  muted: "#8b9aab",
  accent: "#c44b3c",
  ok: "#3d9a6a",
};

/** Page, card, and control styles aligned with admin web. */
export const ui = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: colors.bg },
  title: { color: colors.text, fontSize: 24, fontWeight: "600", marginTop: 48 },
  sub: { color: colors.muted, marginTop: 8, marginBottom: 16, lineHeight: 20, fontSize: 14 },
  kicker: { color: colors.accent, fontSize: 12, letterSpacing: 1, textTransform: "uppercase" },
  card: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.panel,
    borderRadius: 12,
    padding: 20,
    marginBottom: 12,
  },
  cardTitle: { color: colors.text, fontWeight: "600", fontSize: 16, marginTop: 6 },
  cardBody: { color: colors.muted, marginTop: 8, lineHeight: 20, fontSize: 14 },
  fieldLabel: { color: colors.text, fontSize: 14, marginBottom: 6 },
  input: {
    borderWidth: 1,
    borderColor: colors.line,
    backgroundColor: colors.bg,
    color: colors.text,
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    marginBottom: 8,
  },
  button: { backgroundColor: colors.accent, borderRadius: 8, paddingVertical: 12, alignItems: "center", marginTop: 12 },
  buttonMuted: { opacity: 0.45 },
  buttonText: { color: "white", fontWeight: "600" },
  secondary: {
    borderWidth: 1,
    borderColor: colors.line,
    borderRadius: 8,
    paddingVertical: 12,
    alignItems: "center",
    marginTop: 8,
  },
  secondaryText: { color: colors.text, fontWeight: "600" },
  link: { marginTop: 16 },
  linkText: { color: colors.accent, fontWeight: "600" },
  navItem: {
    minHeight: 48,
    paddingVertical: 14,
    justifyContent: "center",
    marginTop: 4,
  },
  navItemText: { color: colors.accent, fontWeight: "600", fontSize: 17 },
  error: { color: colors.accent, marginBottom: 12 },
  msg: { color: colors.ok, marginBottom: 12 },
  badgeRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 8 },
});
