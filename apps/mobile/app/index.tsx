import { APP_NAME } from "@rariro/domain";
import { useEffect, useState } from "react";
import { Pressable, Text, TextInput, View } from "react-native";
import { colors, ui } from "../lib/ui";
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
    <View style={[ui.wrap, { justifyContent: "center", marginTop: 0 }]}>
      <Text style={ui.kicker}>{APP_NAME}</Text>
      <Text style={[ui.title, { marginTop: 12 }]}>Field sign in</Text>
      <Text style={ui.sub}>
        This is the phone app for field staff. Your office creates your account and first password. There is no
        sign-up.
      </Text>
      <TextInput
        autoCapitalize="none"
        autoComplete="email"
        keyboardType="email-address"
        placeholder="Email"
        placeholderTextColor={colors.muted}
        style={ui.input}
        value={email}
        onChangeText={setEmail}
      />
      <TextInput
        secureTextEntry
        placeholder="Password"
        placeholderTextColor={colors.muted}
        style={ui.input}
        value={password}
        onChangeText={setPassword}
      />
      {error ? <Text style={ui.error}>{error}</Text> : null}
      <Pressable style={ui.button} onPress={onLogin} disabled={pending}>
        <Text style={ui.buttonText}>{pending ? "Signing in…" : "Log in"}</Text>
      </Pressable>
    </View>
  );
}

