import { TripRole } from "@rariro/domain";
import { Link, router } from "expo-router";
import { useState } from "react";
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { createCustomInvoice } from "../lib/create-custom-invoice";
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
    <ScrollView style={styles.wrap} contentContainerStyle={{ paddingBottom: 40 }}>
      <Text style={styles.title}>Custom invoice</Text>
      <Text style={styles.sub}>
        Use this after you dismissed a backlog report, or when you need to bill a job that is not on Your trips. It
        still goes to admin for review.
      </Text>
      <TextInput
        style={styles.input}
        placeholder="Job date (09/10/2026)"
        placeholderTextColor="#8b9aab"
        value={jobDate}
        onChangeText={setJobDate}
      />
      <TextInput
        style={styles.input}
        placeholder="Leg"
        placeholderTextColor="#8b9aab"
        keyboardType="number-pad"
        value={leg}
        onChangeText={setLeg}
      />
      <TextInput
        style={styles.input}
        placeholder="Trip reference"
        placeholderTextColor="#8b9aab"
        value={reference}
        onChangeText={setReference}
      />
      <TextInput
        style={styles.input}
        placeholder="Route"
        placeholderTextColor="#8b9aab"
        value={route}
        onChangeText={setRoute}
      />
      <Text style={styles.sub}>Your seat on this job</Text>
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
        style={styles.input}
        placeholder={ownerRole === TripRole.Driver ? "Passenger name" : "Driver name"}
        placeholderTextColor="#8b9aab"
        value={counterpartName}
        onChangeText={setCounterpartName}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable style={styles.button} onPress={onCreate} disabled={busy}>
        <Text style={styles.buttonText}>{busy ? "Creating…" : "Create draft"}</Text>
      </Pressable>
      <Link href="/backlog" replace asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Invoice backlog</Text>
        </Pressable>
      </Link>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 48 },
  sub: { color: "#8b9aab", marginTop: 12, marginBottom: 12, lineHeight: 22 },
  input: {
    borderWidth: 1,
    borderColor: "#243041",
    color: "#e8eef4",
    borderRadius: 8,
    padding: 10,
    marginBottom: 8,
  },
  row: { flexDirection: "row", gap: 8, marginBottom: 12 },
  chip: { borderWidth: 1, borderColor: "#243041", borderRadius: 10, paddingVertical: 10, paddingHorizontal: 16 },
  chipOn: { backgroundColor: "#243041" },
  chipText: { color: "#e8eef4", fontWeight: "600" },
  error: { color: "#c44b3c", marginBottom: 12 },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 14, alignItems: "center", marginTop: 8 },
  buttonText: { color: "white", fontWeight: "600" },
  link: { marginTop: 16 },
  linkText: { color: "#c44b3c", fontWeight: "600" },
});
