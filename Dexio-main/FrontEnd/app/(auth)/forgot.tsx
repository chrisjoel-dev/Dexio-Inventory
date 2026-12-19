import { validateEmail } from "@/lib/validators";
import { apiForgot } from "@/services/api";
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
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

const PLACEHOLDER = "#9CA3AF";

export default function ForgotScreen() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async () => {
    setErr(null); setMsg(null);
    if (!validateEmail(email)) { setErr("Enter a valid email"); return; }
    setLoading(true);
    const res = await apiForgot({ email: email.trim() });
    setLoading(false);
    if (!res.ok) { setErr(res.error); return; }
    setMsg("If an account exists, we'll send an email.");
    router.push({ pathname: "/(auth)/reset", params: { email: email.trim() } });
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top","bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.container}>

          {/* Back to previous (left→right) */}
          <Pressable
            onPress={() => router.back()}
            style={styles.backBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Back to Sign In"
          >
            <Ionicons name="chevron-back" size={20} />
            <Text style={styles.backText}>Back</Text>
          </Pressable>

          <Text style={styles.title}>Forgot password</Text>
          <Text style={styles.subtitle}>Enter your email and we’ll send a 6-digit code.</Text>

          <Text style={styles.label}>Email</Text>
          <View style={styles.inputWrap}>
            <TextInput
              value={email}
              onChangeText={setEmail}
              autoCapitalize="none"
              keyboardType="email-address"
              style={styles.input}
              placeholder="you@example.com"
              placeholderTextColor={PLACEHOLDER}
            />
          </View>

          {err ? <Text style={styles.error}>{err}</Text> : null}
          {msg ? <Text style={styles.info}>{msg}</Text> : null}

          <Pressable style={styles.primaryBtn} onPress={submit} disabled={loading}>
            {loading ? <ActivityIndicator /> : <Text style={styles.primaryBtnText}>Send code</Text>}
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

  backBtn: { flexDirection: "row", alignItems: "center", marginBottom: 8 },
  backText: { marginLeft: 2, fontSize: 14, fontWeight: "600", color: "#111827" },

  title: { fontSize: 28, fontWeight: "800", color: "#111827" },
  subtitle: { color: "#4B5563", marginTop: 6, marginBottom: 16 },

  label: { fontSize: 13, color: "#111827", marginBottom: 8, fontWeight: "600" },
  inputWrap: { backgroundColor: "#fff", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, elevation: 2 },
  input: { fontSize: 16, color: "#111827" },

  primaryBtn: { marginTop: 18, backgroundColor: "#000", paddingVertical: 16, borderRadius: 28, alignItems: "center" },
  primaryBtnText: { color: "#fff", fontWeight: "700", fontSize: 16 },

  error: { color: "#b91c1c", marginTop: 8 },
  info: { color: "#065f46", marginTop: 8 },
});
