import { validateEmail, validatePassword } from "@/lib/validators";
import { apiReset } from "@/services/api";
import { Ionicons } from "@expo/vector-icons";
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

const PLACEHOLDER = "#9CA3AF";

export default function ResetScreen() {
  const params = useLocalSearchParams<{ email?: string }>();
  const [email, setEmail] = useState((params.email as string) || "");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [password2, setPassword2] = useState("");
  const [secure1, setSecure1] = useState(true);
  const [secure2, setSecure2] = useState(true);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async () => {
    setErr(null); setMsg(null);
    if (!validateEmail(email)) { setErr("Enter a valid email"); return; }
    if (!/^\d{6}$/.test(code)) { setErr("Enter the 6-digit code"); return; }
    if (!validatePassword(password)) { setErr("Password must be ≥8 chars, include ≥1 uppercase, and ≥1 number or symbol"); return; }
    if (password !== password2) { setErr("Passwords do not match"); return; }

    setLoading(true);
    const res = await apiReset({ email: email.trim(), code: code.trim(), newPassword: password });
    setLoading(false);
    if (!res.ok) { setErr(res.error); return; }

    setMsg("Password updated. You can sign in now.");
    router.replace("/(auth)/login");
  };

  return (
    <SafeAreaView style={styles.safe} edges={["top","bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <View style={styles.container}>

          {/* Back to Forgot (left→right) */}
          <Pressable
            onPress={() => router.back()}
            style={styles.backBtn}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel="Back to Forgot Password"
          >
            <Ionicons name="chevron-back" size={20} />
            <Text style={styles.backText}>Back</Text>
          </Pressable>

          <Text style={styles.title}>Reset password</Text>
          <Text style={styles.subtitle}>Enter the 6-digit code we emailed you and choose a new password.</Text>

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

          <Text style={[styles.label, { marginTop: 16 }]}>Reset code</Text>
          <View style={styles.inputWrap}>
            <TextInput
              value={code}
              onChangeText={(v)=>setCode(v.replace(/[^\d]/g,"").slice(0,6))}
              keyboardType="number-pad"
              style={styles.input}
              placeholder="123456"
              placeholderTextColor={PLACEHOLDER}
            />
          </View>

          <Text style={[styles.label, { marginTop: 16 }]}>New password</Text>
          <View style={styles.inputWrap}>
            <TextInput
              value={password}
              onChangeText={setPassword}
              secureTextEntry={secure1}
              style={styles.input}
              placeholder="New password"
              placeholderTextColor={PLACEHOLDER}
            />
            <Pressable onPress={()=>setSecure1(s=>!s)} hitSlop={8} style={styles.eyeButton}>
              <Ionicons name={secure1 ? "eye-off" : "eye"} size={20} />
            </Pressable>
          </View>

          <Text style={[styles.label, { marginTop: 16 }]}>Confirm password</Text>
          <View style={styles.inputWrap}>
            <TextInput
              value={password2}
              onChangeText={setPassword2}
              secureTextEntry={secure2}
              style={styles.input}
              placeholder="Repeat password"
              placeholderTextColor={PLACEHOLDER}
            />
            <Pressable onPress={()=>setSecure2(s=>!s)} hitSlop={8} style={styles.eyeButton}>
              <Ionicons name={secure2 ? "eye-off" : "eye"} size={20} />
            </Pressable>
          </View>

          {err ? <Text style={styles.error}>{err}</Text> : null}
          {msg ? <Text style={styles.info}>{msg}</Text> : null}

          <Pressable style={styles.primaryBtn} onPress={submit} disabled={loading}>
            {loading ? <ActivityIndicator /> : <Text style={styles.primaryBtnText}>Update password</Text>}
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
  inputWrap: { position:"relative", backgroundColor: "#fff", borderRadius: 12, paddingHorizontal: 14, paddingVertical: 12, elevation: 2 },
  input: { fontSize: 16, color: "#111827", paddingRight: 48 },

  eyeButton: { position:"absolute", right:0, top:0, bottom:0, width:48, alignItems:"center", justifyContent:"center" },

  primaryBtn: { marginTop: 18, backgroundColor: "#000", paddingVertical: 16, borderRadius: 28, alignItems: "center" },
  primaryBtnText: { color: "#fff", fontWeight: "700", fontSize: 16 },

  error: { color: "#b91c1c", marginTop: 8 },
  info: { color: "#065f46", marginTop: 8 },
});
