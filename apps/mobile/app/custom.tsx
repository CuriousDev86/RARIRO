import { TripRole } from "@rariro/domain";
import { router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { createCustomInvoice } from "../lib/create-custom-invoice";
import { FieldShell, MoreLinks } from "../lib/field-nav";
import { colors, ui } from "../lib/ui";
import { supabase } from "../lib/supabase";

export default function CustomInvoiceScreen() {
  const [jobDate, setJobDate] = useState("");
  const [leg, setLeg] = useState("1");
  const [reference, setReference] = useState("");
  const [route, setRoute] = useState("");
  const [ownerRole, setOwnerRole] = useState<string>(TripRole.Driver);
  const [counterpartName, setCounterpartName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onCreate() {
    if (busy) return;
    setError(null);
    if (!reference.trim()) {
      setError("Add the trip reference.");
      return;
    }
    setBusy(true);
    try {
      const { data: session } = await supabase.auth.getSession();
      if (!session.session) {
        router.replace("/");
        return;
      }
      const result = await createCustomInvoice({
        userId: session.session.user.id,
        jobDate: jobDate.trim(),
        leg: Number(leg) || 1,
        reference,
        route,
        ownerRole,
        counterpartName,
      });
      if ("error" in result) {
        setError(result.error);
        return;
      }
      router.replace(`/invoice/${result.invoiceId}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create custom invoice.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <FieldShell current="/custom">
    <ScrollView style={ui.wrap} contentContainerStyle={{ paddingBottom: 24 }}>
      <Text style={ui.title}>Extra report</Text>
      <Text style={ui.sub}>
        Use this when the job is not on Your trips, or after you dismissed an unsent report. It still goes to the
        Admin for review.
      </Text>
      <TextInput
        style={ui.input}
        placeholder="Job date (DD:MM:YY)"
        placeholderTextColor={colors.muted}
        value={jobDate}
        onChangeText={setJobDate}
      />
      <TextInput
        style={ui.input}
        placeholder="Leg"
        placeholderTextColor={colors.muted}
        keyboardType="number-pad"
        value={leg}
        onChangeText={setLeg}
      />
      <TextInput
        style={ui.input}
        placeholder="Trip reference"
        placeholderTextColor={colors.muted}
        value={reference}
        onChangeText={setReference}
      />
      <TextInput
        style={ui.input}
        placeholder="Route"
        placeholderTextColor={colors.muted}
        value={route}
        onChangeText={setRoute}
      />
      <Text style={ui.sub}>Your seat on this job</Text>
      <View style={styles.row}>
        <Pressable
          style={[styles.chip, ownerRole === TripRole.Driver ? styles.chipOn : null]}
          onPress={() => setOwnerRole(TripRole.Driver)}
        >
          <Text style={styles.chipText}>Driver</Text>
        </Pressable>
        <Pressable
          style={[styles.chip, ownerRole === TripRole.Passenger ? styles.chipOn : null]}
          onPress={() => setOwnerRole(TripRole.Passenger)}
        >
          <Text style={styles.chipText}>Passenger</Text>
        </Pressable>
      </View>
      <TextInput
        style={ui.input}
        placeholder={ownerRole === TripRole.Driver ? "Passenger name" : "Driver name"}
        placeholderTextColor={colors.muted}
        value={counterpartName}
        onChangeText={setCounterpartName}
      />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Pressable style={ui.button} onPress={onCreate} disabled={busy}>
        <Text style={ui.buttonText}>{busy ? "Creating…" : "Create draft"}</Text>
      </Pressable>
      <MoreLinks current="/custom" />
    </ScrollView>
    </FieldShell>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: "row", gap: 8, marginBottom: 12 },
  chip: { borderWidth: 1, borderColor: colors.line, borderRadius: 8, paddingVertical: 10, paddingHorizontal: 16 },
  chipOn: { backgroundColor: colors.line },
  chipText: { color: colors.text, fontWeight: "600" },
});
