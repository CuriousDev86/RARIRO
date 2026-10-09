import { APP_NAME } from "@rariro/domain";
import { useEffect, useState } from "react";
import { Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { router } from "expo-router";
import { supabase } from "../lib/supabase";

export default function LoginScreen() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  useEffect(() => {
    void supabase.auth.getSession().then(({ data }) => {
      if (data.session) router.replace("/home");
    });
  }, []);

  async function onLogin() {
    setPending(true);
    setError(null);
    const { error: signError } = await supabase.auth.signInWithPassword({ email, password });
    setPending(false);
    if (signError) {
      setError(signError.message);
      return;
    }
    router.replace("/home");
  }

  return (
    <View style={styles.wrap}>
      <Text style={styles.kicker}>{APP_NAME}</Text>
      <Text style={styles.title}>Log in</Text>
      <Text style={styles.sub}>No sign up. Your admin creates your account and first password.</Text>
      <TextInput
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        placeholder="Email"
        placeholderTextColor="#8b9aab"
        style={styles.input}
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        secureTextEntry
        placeholder="Password"
        placeholderTextColor="#8b9aab"
        style={styles.input}
        value={password}
        onChangeText={setPassword}
      />
      {error ? <Text style={styles.error}>{error}</Text> : null}
      <Pressable style={styles.button} onPress={onLogin} disabled={pending}>
        <Text style={styles.buttonText}>{pending ? "Signing in…" : "Log in"}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 24, justifyContent: "center", backgroundColor: "#0c1117" },
  kicker: { color: "#c44b3c", letterSpacing: 3, fontSize: 12 },
  title: { color: "#e8eef4", fontSize: 28, fontWeight: "600", marginTop: 12 },
  sub: { color: "#8b9aab", marginTop: 8, marginBottom: 28, lineHeight: 20 },
  input: {
    borderWidth: 1,
    borderColor: "#243041",
    backgroundColor: "#151c24",
    color: "#e8eef4",
    borderRadius: 10,
    padding: 14,
    marginBottom: 12,
  },
  error: { color: "#c44b3c", marginBottom: 12 },
  button: { backgroundColor: "#c44b3c", borderRadius: 10, padding: 14, alignItems: "center" },
  buttonText: { color: "white", fontWeight: "600" },
});
