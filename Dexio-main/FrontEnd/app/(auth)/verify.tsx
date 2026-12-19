import { apiResendVerification, apiVerifyEmail } from "@/services/api";
import { saveSession } from "@/services/session";
import { router, useLocalSearchParams } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

export default function VerifyScreen() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState((params.email as string) || "");
  const [code, setCode] = useState("");
  const [loading, setLoading] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const submit = async () => {
    setErr(null);
    setMsg(null);
    setLoading(true);
    const res = await apiVerifyEmail({ email: email.trim(), code: code.trim() });
    setLoading(false);
    if (!res.ok) {
      setErr(res.error);
      return;
    }

    // Persist session (user is now verified)
    await saveSession(res.data.user);

    setMsg("Verified! Redirecting...");
    router.replace("/onboarding");
  };

  const resend = async () => {
    setErr(null);
    setMsg(null);
    const res = await apiResendVerification({ email: email.trim() });
    if (!res.ok) {
      setErr(res.error);
      return;
    }
    setMsg(res.data.message || "Verification email sent.");
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.container}>
          <Text style={styles.title}>Check your email</Text>
          <Text style={styles.subtitle}>We sent a 5-digit code. Enter it below.</Text>

          <Text style={styles.label}>Email</Text>
          <View style={styles.inputWrap}>
            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              style={styles.input}
              placeholder="you@example.com"
              placeholderTextColor="#9CA3AF"
            />
          </View>

          <Text style={[styles.label, { marginTop: 16 }]}>Verification code</Text>
          <View style={styles.inputWrap}>
            <TextInput
              value={code}
              onChangeText={(v) => setCode(v.replace(/[^\d]/g, "").slice(0, 5))}
              keyboardType="number-pad"
              style={styles.input}
              placeholder="12345"
              placeholderTextColor="#9CA3AF"
            />
          </View>

          {err ? <Text style={styles.error}>{err}</Text> : null}
          {msg ? <Text style={styles.info}>{msg}</Text> : null}

          <Pressable style={styles.primaryBtn} onPress={submit} disabled={loading}>
            {loading ? <ActivityIndicator /> : <Text style={styles.primaryBtnText}>Verify</Text>}
          </Pressable>

          <Pressable style={{ marginTop: 12 }} onPress={resend}>
            <Text style={styles.link}>Resend code</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: "#E5E7EB" },
  container: { flex: 1, padding: 20 },
  title: { fontSize: 28, fontWeight: "800", color: "#111827" },
  subtitle: { color: "#4B5563", marginTop: 6, marginBottom: 16 },
  label: { fontSize: 13, color: "#111827", marginBottom: 8, fontWeight: "600" },
  inputWrap: { backgroundColor: "#fff", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, elevation: 2 },
  input: { fontSize: 16, color: "#111827" },
  primaryBtn: { marginTop: 18, backgroundColor: "#000", paddingVertical: 16, borderRadius: 28, alignItems: "center" },
  primaryBtnText: { color: "#fff", fontWeight: "700", fontSize: 16 },
  link: { color: "#2563EB", fontWeight: "700" },
  error: { color: "#b91c1c", marginTop: 8 },
  info: { color: "#065f46", marginTop: 8 },
});
