import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import {
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  Text,
  TextInput,
  View,
} from "react-native";
import { FieldShell, MoreLinks } from "../lib/field-nav";
import { colors, ui } from "../lib/ui";
import { supabase } from "../lib/supabase";

export default function ProfileScreen() {
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [carLabel, setCarLabel] = useState("");
  const [carReg, setCarReg] = useState("");
  const [accountName, setAccountName] = useState("");
  const [accountNumber, setAccountNumber] = useState("");
  const [sortCode, setSortCode] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [messageOk, setMessageOk] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) {
      router.replace("/");
      return;
    }
    const uid = session.session.user.id;
    const { data: profile, error } = await supabase
      .from("profiles")
      .select(
        "full_name, email, phone, personal_vehicle_label, personal_vehicle_registration, bank_account_name, bank_account_number, bank_sort_code",
      )
      .eq("id", uid)
      .single();
    if (error || !profile) {
      setMessage(error?.message ?? "Could not load your profile.");
      return;
    }
    setFullName(profile.full_name ?? "");
    setEmail(profile.email ?? session.session.user.email ?? "");
    setPhone(profile.phone ?? "");
    setCarLabel(profile.personal_vehicle_label ?? "");
    setCarReg(profile.personal_vehicle_registration ?? "");
    setAccountName(profile.bank_account_name ?? "");
    setAccountNumber(profile.bank_account_number ?? "");
    setSortCode(profile.bank_sort_code ?? "");
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  async function save() {
    if (saving) return;
    setMessage(null);
    if (password && password.length < 8) {
      setMessageOk(false);
      setMessage("New password must be at least 8 characters. Nothing was saved.");
      return;
    }
    const { data: session } = await supabase.auth.getSession();
    if (!session.session) return;
    setSaving(true);
    try {
      await saveProfile(session.session.user.id);
    } finally {
      setSaving(false);
    }
  }

  async function saveProfile(userId: string) {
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
      .eq("id", userId);
    if (error) {
      setMessageOk(false);
      setMessage(error.message);
      return;
    }
    if (password) {
      const { error: pwError } = await supabase.auth.updateUser({ password });
      if (pwError) {
        setMessageOk(false);
        setMessage(`Details saved, but the password was not changed: ${pwError.message}`);
        return;
      }
      setPassword("");
    }
    await load();
    setMessageOk(true);
    setMessage(password ? "Saved. Your password has changed." : "Saved.");
  }

  async function logout() {
    await supabase.auth.signOut();
    router.replace("/");
  }

  return (
    <FieldShell current="/profile">
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        style={ui.wrap}
        contentContainerStyle={{ paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        automaticallyAdjustKeyboardInsets
      >
        <Text style={ui.title}>Your details</Text>
        <Text style={ui.cardTitle}>{fullName || "—"}</Text>
        {email ? <Text style={ui.sub}>{email}</Text> : null}
        <Text style={ui.sub}>
          Phone, personal car, and bank for pay. Other field staff cannot see this. Name and email are changed by the
          Admin on People.
        </Text>

        <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <Field label="Personal car" value={carLabel} onChangeText={setCarLabel} />
        <Field label="Registration" value={carReg} onChangeText={setCarReg} autoCapitalize="characters" />
        <Field label="Bank account name" value={accountName} onChangeText={setAccountName} />
        <Field label="Account number" value={accountNumber} onChangeText={setAccountNumber} keyboardType="number-pad" />
        <Field label="Sort code" value={sortCode} onChangeText={setSortCode} />
        <Field
          label="New password (optional)"
          value={password}
          onChangeText={setPassword}
          secureTextEntry
          autoCapitalize="none"
        />

        {message ? <Text style={messageOk ? ui.msg : ui.error}>{message}</Text> : null}
        <Pressable style={[ui.button, saving ? ui.buttonMuted : null]} disabled={saving} onPress={save}>
          <Text style={ui.buttonText}>{saving ? "Saving…" : "Save"}</Text>
        </Pressable>
        <Pressable style={ui.button} onPress={logout}>
          <Text style={ui.buttonText}>Log out</Text>
        </Pressable>
        <MoreLinks current="/profile" />
      </ScrollView>
    </KeyboardAvoidingView>
    </FieldShell>
  );
}

function Field({
  label,
  value,
  onChangeText,
  secureTextEntry,
  keyboardType,
  autoCapitalize,
}: {
  label: string;
  value: string;
  onChangeText: (text: string) => void;
  secureTextEntry?: boolean;
  keyboardType?: "default" | "number-pad" | "phone-pad";
  autoCapitalize?: "none" | "sentences" | "words" | "characters";
}) {
  return (
    <View style={{ marginTop: 12 }}>
      <Text style={ui.fieldLabel}>{label}</Text>
      <TextInput
        style={ui.input}
        value={value}
        onChangeText={onChangeText}
        placeholderTextColor={colors.muted}
        secureTextEntry={secureTextEntry}
        keyboardType={keyboardType}
        autoCapitalize={autoCapitalize}
      />
    </View>
  );
}

