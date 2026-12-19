import { validateEmail, validatePassword } from "@/lib/validators";
import { apiRegister } from "@/services/api";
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

const RegisterScreen: React.FC = () => {
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [secure, setSecure] = useState(true);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [fieldErr, setFieldErr] = useState<{ email?: string; name?: string; password?: string }>({});

  const getFieldErrors = () => {
    const fe: typeof fieldErr = {};
    if (!name.trim()) fe.name = "Please enter your name";
    if (!validateEmail(email)) fe.email = "Enter a valid email (e.g. you@example.com)";
    if (!validatePassword(password)) fe.password = "Min 8 chars, include an uppercase and a number or symbol";
    return fe;
  };

  const handleRegister = async () => {
    setErr(null);

    const fe = getFieldErrors();
    setFieldErr(fe);
    if (Object.keys(fe).length) return;

    setLoading(true);
    const res = await apiRegister({ name: name.trim(), email: email.trim(), password });
    setLoading(false);

    if (!res.ok) {
      setErr(res.error);
      return;
    }

    // After successful register, go verify
    router.push({ pathname: "/(auth)/verify", params: { email: email.trim() } });
  };

  const invalidStyle = (hasError: boolean) =>
    hasError ? { borderWidth: 1, borderColor: "#b91c1c" } : null;

  return (
    <SafeAreaView style={styles.safe} edges={["top", "bottom"]}>
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <View style={styles.headerBlock}>
            <Text style={styles.title}>Create your new{"\n"}account</Text>
            <Text style={styles.subtitle}>Create an account to start finding the food you like</Text>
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

            <Text style={[styles.label, styles.mt16]}>Name</Text>
            <View style={[styles.inputWrap, invalidStyle(!!fieldErr.name)]}>
              <TextInput
                placeholder="Your name"
                placeholderTextColor="#9CA3AF"
                value={name}
                onChangeText={(v) => {
                  setName(v);
                  if (fieldErr.name) setFieldErr({ ...fieldErr, name: undefined });
                }}
                autoCapitalize="words"
                autoCorrect={false}
                style={styles.input}
                textContentType="name"
              />
            </View>
            {fieldErr.name ? <Text style={styles.errorText}>{fieldErr.name}</Text> : null}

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
                textContentType="newPassword"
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

            {err ? <Text style={[styles.errorText, { marginTop: 8 }]}>{err}</Text> : null}

            <Pressable
              style={[styles.primaryBtn, loading && { opacity: 0.9 }]}
              onPress={handleRegister}
              disabled={loading}
            >
              {loading ? <ActivityIndicator /> : <Text style={styles.primaryBtnText}>Register</Text>}
            </Pressable>

            <View style={styles.bottomRow}>
              <Text style={styles.bottomText}>Already have an account? </Text>
              <Link href="/(auth)/login" asChild>
                <Pressable>
                  <Text style={styles.linkText}>Sign In</Text>
                </Pressable>
              </Link>
            </View>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

export default RegisterScreen;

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

  primaryBtn: {
    marginTop: 22,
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
