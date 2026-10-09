import { Link, router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { supabase } from "../lib/supabase";

export default function ProfileScreen() {
  const [phone, setPhone] = useState("");
  const [carLabel, setCarLabel] = useState("");
  const [carReg, setCarReg] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [sortCode, setSortCode] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [legLabel, setLegLabel] = useState<string>("No current trip");

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      router.replace("/");
      return;
    }
    const uid = session.session.user.id;
    const { data: profile } = await supabase
      .from("profiles")
      .select(
        "phone, personal_vehicle_label, personal_vehicle_registration, bank_account_name, bank_account_number, bank_sort_code",
      )
      .eq("id", uid)
      .single();
    if (profile) {
      setPhone(profile.phone ?? "");
      setCarLabel(profile.personal_vehicle_label ?? "");
      setCarReg(profile.personal_vehicle_registration ?? "");
      setAccountName(profile.bank_account_name ?? "");
      setAccountNumber(profile.bank_account_number ?? "");
      setSortCode(profile.bank_sort_code ?? "");
    }

    const { data: asg } = await supabase
      .from("assignments")
      .select("trip_id, trip_role, status")
      .eq("user_id", uid)
      .in("status", ["live", "accepted", "pending_accept"]);
    const live = asg?.find((a) => a.status === "live") ?? asg?.[0];
    if (live) {
      const { data: trip } = await supabase
        .from("trips")
        .select("leg, reference, status")
        .eq("id", live.trip_id)
        .single();
      if (trip && trip.status !== "closed") {
        setLegLabel(`Leg ${trip.leg} · ${trip.reference} · ${live.trip_role}`);
      } else {
        setLegLabel("No current trip");
      }
    } else {
      setLegLabel("No current trip");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    setMessage(null);
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return;
    const { error } = await supabase
      .from("profiles")
      .update({
        phone: phone || null,
        personal_vehicle_label: carLabel || null,
        personal_vehicle_registration: carReg || null,
        bank_account_name: accountName || null,
        bank_account_number: accountNumber || null,
        bank_sort_code: sortCode || null,
      })
      .eq("id", session.session.user.id);
    if (error) {
      setMessage(error.message);
      return;
    }
    if (password.length >= 8) {
      const { error: pwError } = await supabase.auth.updateUser({ password });
      if (pwError) {
        setMessage(pwError.message);
        return;
      }
      setPassword("");
    }
    setMessage("Saved.");
  }

  async function logout() {
    await supabase.auth.signOut();
    router.replace("/");
  }

  return (
    <View style={styles.wrap}>
      <Text style={styles.title}>Profile</Text>
      <Text style={styles.current}>{legLabel}</Text>
      <TextInput style={styles.input} placeholder="Phone" placeholderTextColor="#8b9aab" value={phone} onChangeText={setPhone} />
      <TextInput style={styles.input} placeholder="Personal car" placeholderTextColor="#8b9aab" value={carLabel} onChangeText={setCarLabel} />
      <TextInput style={styles.input} placeholder="Registration" placeholderTextColor="#8b9aab" value={carReg} onChangeText={setCarReg} />
      <TextInput style={styles.input} placeholder="Account name" placeholderTextColor="#8b9aab" value={accountName} onChangeText={setAccountName} />
      <TextInput style={styles.input} placeholder="Account number" placeholderTextColor="#8b9aab" value={accountNumber} onChangeText={setAccountNumber} />
      <TextInput style={styles.input} placeholder="Sort code" placeholderTextColor="#8b9aab" value={sortCode} onChangeText={setSortCode} />
      <TextInput
        style={styles.input}
        placeholder="New password (optional)"
        placeholderTextColor="#8b9aab"
        secureTextEntry
        value={password}
        onChangeText={setPassword}
      />
      {message ? <Text style={styles.msg}>{message}</Text> : null}
      <Pressable style={styles.button} onPress={save}>
        <Text style={styles.buttonText}>Save</Text>
      </Pressable>
      <Link href="/notices" asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Notices</Text>
        </Pressable>
      </Link>
      <Link href="/backlog" replace asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Invoice backlog</Text>
        </Pressable>
      </Link>
      <Link href="/custom" asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Custom invoice</Text>
        </Pressable>
      </Link>
      <Link href="/home" replace asChild>
        <Pressable style={styles.link}>
          <Text style={styles.linkText}>Your trips</Text>
        </Pressable>
      </Link>
      <Pressable style={styles.link} onPress={logout}>
        <Text style={styles.linkText}>Log out</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, backgroundColor: "#0c1117" },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 48 },
  current: { color: "#c44b3c", marginTop: 8, marginBottom: 16 },
  input: {
    borderWidth: 1,
    borderColor: "#243041",
    backgroundColor: "#151c24",
    color: "#e8eef4",
    borderRadius: 10,
    padding: 12,
    marginBottom: 10,
  },
  msg: { color: "#3d9a6a", marginBottom: 12 },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 14, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "600" },
  link: { marginTop: 20 },
  linkText: { color: "#8b9aab" },
});
