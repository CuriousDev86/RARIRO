import { Text, View } from "react-native";

const tones: Record<string, { bg: string; fg: string; label: string }> = {
  pending_accept: { bg: "#3a1c18", fg: "#f0a090", label: "To accept" },
  accepted: { bg: "#2a2418", fg: "#e0c070", label: "Accepted" },
  live: { bg: "#173322", fg: "#7dcca0", label: "Live" },
  completed: { bg: "#173322", fg: "#7dcca0", label: "Completed" },
  forfeited: { bg: "#2a2f38", fg: "#8b9aab", label: "Forfeited" },
  custom: { bg: "#1c2838", fg: "#8eb4e0", label: "Custom" },
  draft: { bg: "#2a2f38", fg: "#8b9aab", label: "Draft" },
  ready: { bg: "#2a2418", fg: "#e0c070", label: "Ready — waiting" },
  in_review: { bg: "#1c2838", fg: "#8eb4e0", label: "In review" },
  returned: { bg: "#3a1c18", fg: "#f0a090", label: "Returned — needs update" },
  accepted_invoice: { bg: "#173322", fg: "#7dcca0", label: "Accepted" },
  exported: { bg: "#173322", fg: "#7dcca0", label: "Exported" },
  invoice_returned: { bg: "#3a1c18", fg: "#f0a090", label: "Returned" },
  invoice_exported: { bg: "#173322", fg: "#7dcca0", label: "Exported" },
  unread: { bg: "#3a1c18", fg: "#f0a090", label: "Unread" },
  admin_invoice: { bg: "#2a2418", fg: "#e0c070", label: "Admin" },
};

export function StatusBadge({ status }: { status: string }) {
  const key = status === "accepted" ? "accepted" : status;
  const tone = tones[key] ?? { bg: "#2a2f38", fg: "#8b9aab", label: status.replaceAll("_", " ") };
  return (
    <View style={{ alignSelf: "flex-start", backgroundColor: tone.bg, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 4 }}>
      <Text style={{ color: tone.fg, fontSize: 11, fontWeight: "700", letterSpacing: 0.4, textTransform: "uppercase" }}>{tone.label}</Text>
    </View>
  );
}

export function InvoiceStatusBadge({ status }: { status: string }) {
  const mapped = status === "accepted" ? "accepted_invoice" : status;
  return <StatusBadge status={mapped} />;
}
