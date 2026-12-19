import { validateEmail } from "@/lib/validators";
import { apiLogin } from "@/services/api";
import { saveSession } from "@/services/session";
import { Ionicons } from "@expo/vector-icons";
import { Link, router } from "expo-router";
import React, { useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

const LoginScreen: React.FC = () => {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [secure, setSecure] = useState(true);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<{ email?: string; password?: string }>({});

  const getFieldErrors = () => {
    const fe: typeof fieldErr = {};
    if (!validateEmail(email)) fe.email = "Enter a valid email (e.g. you@example.com)";
    if (!password.trim()) fe.password = "Enter your password";
    return fe;
  };

  const handleSignIn = async () => {
    setErr(null);

    const fe = getFieldErrors();
    setFieldErr(fe);
    if (Object.keys(fe).length) return;

    setLoading(true);
    const res = await apiLogin({ email: email.trim(), password });
    setLoading(false);

    if (!res.ok) {
      if (res.status === 403) {
        router.push({ pathname: "/(auth)/verify", params: { email: email.trim() } });
      } else {
        setErr(res.error);
      }
      return;
    }

    // Persist session for later (scanner needs householdId/userId)
    await saveSession(res.data.user);

    router.replace("/(tabs)");
  };

  const invalidStyle = (hasError: boolean) =>
    hasError ? { borderWidth: 1, borderColor: "#b91c1c" } : null;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.headerBlock}>
            <Text style={styles.title}>Sign in to your{"\n"}account</Text>
            <Text style={styles.subtitle}>Please sign in to your account</Text>
          </View>

          <View style={styles.form}>
            <Text style={styles.label}>Email address</Text>
            <View style={[styles.inputWrap, invalidStyle(!!fieldErr.email)]}>
              <TextInput
                placeholder="you@example.com"
                placeholderTextColor="#9CA3AF"
                value={email}
                onChangeText={(v) => {
                  setEmail(v);
                  if (fieldErr.email) setFieldErr({ ...fieldErr, email: undefined });
                }}
                keyboardType="email-address"
                autoCapitalize="none"
                autoCorrect={false}
                style={styles.input}
                textContentType="emailAddress"
              />
            </View>
            {fieldErr.email ? <Text style={styles.errorText}>{fieldErr.email}</Text> : null}

            <Text style={[styles.label, styles.mt16]}>Password</Text>
            <View style={[styles.inputWrap, invalidStyle(!!fieldErr.password)]}>
              <TextInput
                placeholder="Password"
                placeholderTextColor="#9CA3AF"
                value={password}
                onChangeText={(v) => {
                  setPassword(v);
                  if (fieldErr.password) setFieldErr({ ...fieldErr, password: undefined });
                }}
                secureTextEntry={secure}
                style={styles.input}
                textContentType="password"
              />
              <Pressable
                onPress={() => setSecure((s) => !s)}
                hitSlop={8}
                style={styles.eyeButton}
                accessibilityRole="button"
                accessibilityLabel={secure ? "Show password" : "Hide password"}
              >
                <Ionicons name={secure ? "eye-off" : "eye"} size={20} />
              </Pressable>
            </View>
            {fieldErr.password ? <Text style={styles.errorText}>{fieldErr.password}</Text> : null}

            <Pressable onPress={() => router.push("/(auth)/forgot")} style={styles.forgotWrap}>
              <Text style={styles.forgotText}>Forgot password?</Text>
            </Pressable>

            {err ? <Text style={[styles.errorText, { marginTop: 8 }]}>{err}</Text> : null}

            <Pressable
              style={[styles.primaryBtn, loading && { opacity: 0.7 }]}
              onPress={handleSignIn}
              disabled={loading}
            >
              {loading ? <ActivityIndicator /> : <Text style={styles.primaryBtnText}>Sign In</Text>}
            </Pressable>

            <View style={styles.bottomRow}>
              <Text style={styles.bottomText}>Don’t have an account? </Text>
              <Link href="/(auth)/register" asChild>
                <Pressable>
                  <Text style={styles.linkText}>Register</Text>
                </Pressable>
              </Link>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

export default LoginScreen;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  safe: { flex: 1, backgroundColor: "#E5E7EB" },
  scroll: { flexGrow: 1, paddingHorizontal: 20, paddingBottom: 24 },
  headerBlock: { marginTop: 8, marginBottom: 24 },
  title: { fontSize: 32, fontWeight: "800", color: "#111827", lineHeight: 36 },
  subtitle: { marginTop: 8, fontSize: 14, color: "#4B5563" },

  form: { marginTop: 8 },
  label: { fontSize: 13, color: "#111827", marginBottom: 8, fontWeight: "600" },
  mt16: { marginTop: 16 },

  inputWrap: {
    position: "relative",
    backgroundColor: "#fff",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    shadowColor: "#000",
    shadowOpacity: 0.06,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  input: { fontSize: 16, color: "#111827", paddingRight: 48 },
  eyeButton: {
    position: "absolute",
    right: 0, top: 0, bottom: 0, width: 48,
    alignItems: "center", justifyContent: "center",
  },

  errorText: { color: "#b91c1c", marginTop: 6 },

  forgotWrap: { marginTop: 12, alignSelf: "flex-start" },
  forgotText: { color: "#2563EB", fontSize: 13, fontWeight: "600" },

  primaryBtn: {
    marginTop: 20,
    backgroundColor: "#000",
    paddingVertical: 16,
    borderRadius: 28,
    alignItems: "center",
  },
  primaryBtnText: { color: "#fff", fontWeight: "700", fontSize: 16 },

  bottomRow: {
    flexDirection: "row",
    justifyContent: "center",
    marginTop: 28,
    alignItems: "center",
  },
  bottomText: { color: "#4B5563", fontSize: 14 },
  linkText: { color: "#2563EB", fontSize: 14, fontWeight: "700" },
});
