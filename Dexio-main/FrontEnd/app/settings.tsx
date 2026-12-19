import {
  apiDeleteAccount,
  apiGetMyHousehold,
  apiGetUserProfile,
  apiInvite,
  apiJoin,
  apiLeaveHousehold,
  apiUpdateAccountName,
  type ApiHouseholdMember,
  type ApiHouseholdSummary,
} from "@/services/api";
import { clearSession, getSession, updateSession, type Session } from "@/services/session";
import { FontAwesome } from "@expo/vector-icons";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";
import {
  ActivityIndicator,
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from "react-native";

const SECTION_SPACING = 20;

export default function SettingsScreen() {
  const router = useRouter();

  const [loadingSession, setLoadingSession] = useState(true);
  const [email, setEmail] = useState<string | undefined>(undefined);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);

  const [householdName, setHouseholdName] = useState<string | null>(null);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [householdLoading, setHouseholdLoading] = useState(true);
  const [householdError, setHouseholdError] = useState<string | null>(null);
  const [myMember, setMyMember] = useState<ApiHouseholdMember | null>(null);
  const [isCreator, setIsCreator] = useState(false);

  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteBusy, setInviteBusy] = useState(false);

  const [joinEmail, setJoinEmail] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [joinBusy, setJoinBusy] = useState(false);

  const [leaveBusy, setLeaveBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);

  const [showHouseholdCards, setShowHouseholdCards] = useState(true);
  const [showAccountCards, setShowAccountCards] = useState(true);

  const [nameInput, setNameInput] = useState("");
  const [originalName, setOriginalName] = useState<string | null>(null);
  const [nameBusy, setNameBusy] = useState(false);
  const [profileLoading, setProfileLoading] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    if (Platform.OS === "android") {
      ToastAndroid.show(message, ToastAndroid.SHORT);
    } else {
      Alert.alert("Notice", message);
    }
  }, []);

  const applyHouseholdSummary = useCallback(
    (summary: ApiHouseholdSummary | null) => {
      setHouseholdError(null);
      if (!summary) {
        setHouseholdName(null);
        setHouseholdId(null);
        setMyMember(null);
        setIsCreator(false);
        void updateSession({ householdId: "" }).catch(() => null);
        return;
      }
      const nextHouseholdId = summary.household?.householdId ?? null;
      setHouseholdName(summary.household?.name ?? null);
      setHouseholdId(nextHouseholdId ?? null);
      if (nextHouseholdId) {
        void updateSession({ householdId: nextHouseholdId }).catch(() => null);
      } else {
        void updateSession({ householdId: "" }).catch(() => null);
      }
      const members = Array.isArray(summary.members) ? summary.members : [];
      const sessionEmail = email ? email.trim().toLowerCase() : null;
      const currentMember =
        members.find((member) => {
          const memberEmail = member.email ? member.email.trim().toLowerCase() : null;
          if (
            sessionUserId &&
            (member.appUserId === sessionUserId || member.userMongoId === sessionUserId)
          ) {
            return true;
          }
          if (sessionEmail && memberEmail && sessionEmail === memberEmail) {
            return true;
          }
          return false;
        }) || null;
      setMyMember(currentMember);
      setIsCreator(!!currentMember?.isCreator);
    },
    [email, sessionUserId]
  );

  const refreshHousehold = useCallback(async () => {
    const res = await apiGetMyHousehold();
    if (!res.ok) {
      throw new Error(res.error);
    }
    applyHouseholdSummary(res.data);
    return res.data;
  }, [applyHouseholdSummary]);

  const refreshProfile = useCallback(async () => {
    const res = await apiGetUserProfile();
    if (!res.ok) {
      throw new Error(res.error);
    }
    const nextName = (res.data.user?.name ?? "").trim();
    setOriginalName(nextName ? nextName : null);
    setNameInput(nextName);
    const patch: Partial<Session> = {
      name: nextName ? nextName : undefined,
    };
    const nextHouseholdId =
      typeof res.data.user?.householdId === "string" ? res.data.user.householdId : null;
    if (nextHouseholdId && nextHouseholdId.trim()) {
      patch.householdId = nextHouseholdId;
      setHouseholdId(nextHouseholdId);
    }
    await updateSession(patch);
    return res.data;
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const session = await getSession();
        if (!active) return;
        setEmail(session.email || undefined);
        setSessionUserId(session.userId || null);
        setHouseholdId(session.householdId || null);
        const initialName = (session.name ?? "").trim();
        setNameInput(initialName);
        setOriginalName(initialName ? initialName : null);
        setJoinEmail((prev) => (prev ? prev : session.email || ""));
      } catch {
        if (active) {
          router.replace("/(auth)/login");
        }
      } finally {
        if (active) {
          setLoadingSession(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [router]);

  useEffect(() => {
    if (!sessionUserId) {
      setHouseholdLoading(false);
      return;
    }
    let active = true;
    setHouseholdLoading(true);
    setHouseholdError(null);
    refreshHousehold()
      .catch((err: any) => {
        if (!active) return;
        setHouseholdError(err?.message || "Unable to load household.");
      })
      .finally(() => {
        if (active) {
          setHouseholdLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [refreshHousehold, sessionUserId]);

  useEffect(() => {
    if (!sessionUserId) return;
    let active = true;
    setProfileLoading(true);
    setProfileError(null);
    refreshProfile()
      .catch((err: any) => {
        if (!active) return;
        setProfileError(err?.message || "Unable to load account details.");
      })
      .finally(() => {
        if (active) {
          setProfileLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [sessionUserId, refreshProfile]);

  useFocusEffect(
    useCallback(() => {
      if (!sessionUserId) return;
      void refreshHousehold().catch(() => null);
      void refreshProfile().catch(() => null);
    }, [sessionUserId, refreshHousehold, refreshProfile])
  );

  const handleInvite = async () => {
    const emailInput = inviteEmail.trim();
    if (!emailInput) {
      Alert.alert("Invite", "Enter an email address to send an invite.");
      return;
    }
    setInviteBusy(true);
    try {
      const res = await apiInvite(emailInput);
      if (!res.ok) throw new Error(res.error);
      setInviteEmail("");
      showToast("Code sent (check email)");
    } catch (err: any) {
      Alert.alert("Invite failed", err?.message || "Unable to send invite right now.");
    } finally {
      setInviteBusy(false);
    }
  };

  const performJoin = async (emailInput: string, codeInput: string) => {
    setJoinBusy(true);
    try {
      const res = await apiJoin({ email: emailInput, code: codeInput });
      if (!res.ok) throw new Error(res.error);
      applyHouseholdSummary(res.data);
      const nextHouseholdId = res.data.household?.householdId;
      if (nextHouseholdId) {
        await updateSession({ householdId: nextHouseholdId });
        setHouseholdId(nextHouseholdId);
      }
      setJoinCode("");
      setJoinEmail(emailInput);
      await refreshHousehold().catch(() => null);
      await refreshProfile().catch(() => null);
      showToast("Joined household");
    } catch (err: any) {
      Alert.alert("Join failed", err?.message || "Unable to join this household.");
    } finally {
      setJoinBusy(false);
    }
  };

  const handleJoin = () => {
    const emailInput = joinEmail.trim();
    const codeInput = joinCode.trim();
    if (!emailInput || !codeInput) {
      Alert.alert("Join household", "Enter your email and the 6-digit invite code.");
      return;
    }
    if (!/^\d{6}$/.test(codeInput)) {
      Alert.alert("Join household", "Invite code should be 6 digits.");
      return;
    }
    const warning =
      "Joining another household will overwrite your current household ID and remove all inventory items, categories, appliances, and preferences tied to it. This action cannot be undone. Continue?";
    Alert.alert("Join household", warning, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Join",
        style: "destructive",
        onPress: () => void performJoin(emailInput, codeInput),
      },
    ]);
  };

  const performLeaveHousehold = async () => {
    setLeaveBusy(true);
    try {
      const res = await apiLeaveHousehold();
      if (!res.ok) throw new Error(res.error);
      applyHouseholdSummary(res.data);
      const nextHouseholdId = res.data.household?.householdId;
      if (nextHouseholdId) {
        await updateSession({ householdId: nextHouseholdId });
        setHouseholdId(nextHouseholdId);
      }
      showToast("Created a new personal household");
    } catch (err: any) {
      Alert.alert("Leave household", err?.message || "Unable to leave the household right now.");
    } finally {
      setLeaveBusy(false);
    }
  };

  const handleLeaveHousehold = () => {
    const message =
      "Leaving will remove you from your current household. If you are the last member, all inventory items, categories, appliances, and preferences tied to it will be deleted. A new household ID will be created for you. Continue?";
    Alert.alert("Leave household", message, [
      { text: "Cancel", style: "cancel" },
      { text: "Leave", style: "destructive", onPress: () => void performLeaveHousehold() },
    ]);
  };

  const handleSaveAccountName = useCallback(async () => {
    const trimmed = nameInput.trim();
    if (!trimmed) {
      Alert.alert("Account name", "Enter a name for your account.");
      return;
    }
    const current = (originalName ?? "").trim();
    if (trimmed === current) {
      showToast("Name already up to date");
      return;
    }
    setNameBusy(true);
    setProfileError(null);
    try {
      const res = await apiUpdateAccountName(trimmed);
      if (!res.ok) throw new Error(res.error);
      const serverName = (res.data.user?.name ?? "").trim();
      const nextName = serverName || trimmed;
      await updateSession({ name: nextName ? nextName : undefined });
      setOriginalName(nextName ? nextName : null);
      setNameInput(nextName);
      await refreshProfile().catch(() => null);
      showToast("Account name updated");
    } catch (err: any) {
      Alert.alert("Account name", err?.message || "Unable to update your name right now.");
    } finally {
      setNameBusy(false);
    }
  }, [nameInput, originalName, refreshProfile, showToast]);

  const handleLogout = async () => {
    try {
      await clearSession();
    } finally {
      router.replace("/(auth)/login");
    }
  };

  const executeAccountDeletion = useCallback(async () => {
    if (deleteBusy) return;
    setDeleteBusy(true);
    try {
      const res = await apiDeleteAccount();
      if (!res.ok) throw new Error(res.error);
      await clearSession();
      showToast("Account deleted");
      router.replace("/(auth)/login");
    } catch (err: any) {
      const message = err?.message || "Unable to delete your account right now.";
      if (Platform.OS === "android") {
        ToastAndroid.show(message, ToastAndroid.LONG);
      } else {
        Alert.alert("Delete account failed", message);
      }
    } finally {
      setDeleteBusy(false);
    }
  }, [deleteBusy, router, showToast]);

  const handleDeleteAccount = useCallback(() => {
    if (deleteBusy) return;
    const warning =
      "This permanently removes your profile, households, inventory items, barcode categories, recipes, and invites. This action cannot be undone.";
    Alert.alert("Delete account", warning, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          void executeAccountDeletion();
        },
      },
    ]);
  }, [deleteBusy, executeAccountDeletion]);

  if (loadingSession) {
    return (
      <View style={styles.loadingContainer}>
        <ActivityIndicator size="large" color="#2a8f78" />
      </View>
    );
  }

  const trimmedName = nameInput.trim();
  const disableNameSave = !trimmedName || trimmedName === (originalName?.trim() ?? "");

  return (
    <ScrollView style={styles.container} contentContainerStyle={styles.scrollContent}>
      <LinearGradient colors={["#0f4339", "#2a8f78"]} style={styles.headerGradient}>
        <View style={styles.headerTopRow}>
          <Pressable
            onPress={() => router.back()}
            accessibilityRole="button"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <FontAwesome name="chevron-left" size={18} color="#ffffff" />
          </Pressable>
          <Text style={styles.headerTitle}>Settings</Text>
          <View style={{ width: 18 }} />
        </View>
        <Text style={styles.headerSubtitle}>
          Manage households and your account preferences
        </Text>
      </LinearGradient>

      <View style={styles.content}>
        <View style={styles.toggleSection}>
          <Pressable
            style={styles.toggleButton}
            onPress={() => setShowHouseholdCards((prev) => !prev)}
            accessibilityRole="button"
          >
            <Text style={styles.toggleLabel}>Household Options and Overview</Text>
            <FontAwesome
              name={showHouseholdCards ? "chevron-up" : "chevron-down"}
              size={16}
              color="#0f4339"
            />
          </Pressable>

          {showHouseholdCards ? (
            <View style={styles.sectionContent}>
              <View style={styles.card}>
                <Text style={styles.cardHeading}>Household Overview</Text>
                {householdLoading ? (
                  <View style={styles.inlineLoading}>
                    <ActivityIndicator color="#2a8f78" />
                    <Text style={styles.inlineLoadingText}>Loading household...</Text>
                  </View>
                ) : householdError ? (
                  <Text style={styles.errorText}>{householdError}</Text>
                ) : (
                  <View style={{ gap: 6 }}>
                    <Text style={styles.detailLabel}>Current household</Text>
                    <Text style={styles.detailValue}>
                      {householdName ? householdName : "Personal Household"}
                    </Text>
                    {householdId ? (
                      <>
                        <Text style={styles.detailLabel}>Household ID</Text>
                        <Text style={styles.detailValueMuted}>{householdId}</Text>
                      </>
                    ) : null}
                    <Text style={styles.detailHint}>
                      Invites and household updates apply to this account.
                    </Text>
                  </View>
                )}
              </View>

              {isCreator ? (
                <View style={styles.card}>
                  <Text style={styles.cardHeading}>Invite a member</Text>
                  <View style={styles.inviteRow}>
                    <TextInput
                      style={styles.inviteInput}
                      placeholder="guest@example.com"
                      autoCapitalize="none"
                      keyboardType="email-address"
                      value={inviteEmail}
                      onChangeText={setInviteEmail}
                      editable={!inviteBusy}
                    />
                    <Pressable
                      style={[styles.inviteButton, inviteBusy && styles.inviteButtonDisabled]}
                      onPress={handleInvite}
                      disabled={inviteBusy}
                      accessibilityRole="button"
                    >
                      <Text style={styles.inviteButtonText}>
                        {inviteBusy ? "Sending..." : "Invite"}
                      </Text>
                    </Pressable>
                  </View>
                  <Text style={styles.cardHint}>
                    A 6-digit code is emailed to your guest and expires in 15 minutes.
                  </Text>
                </View>
              ) : null}

              <View style={styles.card}>
                <Text style={styles.cardHeading}>Join a household</Text>
                <Text style={styles.cardHint}>
                  {myMember
                    ? "Entering a new code will replace your current household and delete its inventory, categories, appliances, and preferences."
                    : "Enter the invite code that was emailed to you to join an existing household."}
                </Text>
                <TextInput
                  style={styles.input}
                  placeholder="Your email"
                  autoCapitalize="none"
                  keyboardType="email-address"
                  value={joinEmail}
                  onChangeText={setJoinEmail}
                  editable={!joinBusy}
                />
                <TextInput
                  style={styles.input}
                  placeholder="6-digit code"
                  keyboardType="number-pad"
                  value={joinCode}
                  onChangeText={(value) => setJoinCode(value.replace(/[^0-9]/g, "").slice(0, 6))}
                  editable={!joinBusy}
                />
                <Pressable
                  style={[styles.primaryButton, joinBusy && styles.primaryButtonDisabled]}
                  onPress={handleJoin}
                  disabled={joinBusy}
                  accessibilityRole="button"
                >
                  <Text style={styles.primaryButtonText}>
                    {joinBusy ? "Joining..." : "Join Household"}
                  </Text>
                </Pressable>
              </View>

              {myMember ? (
                <View style={styles.card}>
                  <Text style={styles.cardHeading}>Leave household</Text>
                  <Text style={styles.cardHint}>
                    Leaving creates a brand new personal household for you. If you are the last
                    member, your current household&apos;s data is permanently removed.
                  </Text>
                  <Pressable
                    style={[styles.dangerButton, leaveBusy && styles.dangerButtonDisabled]}
                    onPress={handleLeaveHousehold}
                    disabled={leaveBusy}
                    accessibilityRole="button"
                  >
                    <Text style={styles.dangerButtonText}>
                      {leaveBusy ? "Leaving..." : "Leave Household"}
                    </Text>
                  </Pressable>
                </View>
              ) : null}
            </View>
          ) : null}
        </View>

        <View style={styles.toggleSection}>
          <Pressable
            style={styles.toggleButton}
            onPress={() => setShowAccountCards((prev) => !prev)}
            accessibilityRole="button"
          >
            <Text style={styles.toggleLabel}>Account Options</Text>
            <FontAwesome
              name={showAccountCards ? "chevron-up" : "chevron-down"}
              size={16}
              color="#0f4339"
            />
          </Pressable>

          {showAccountCards ? (
            <View style={styles.sectionContent}>
              <View style={styles.card}>
                <Text style={styles.cardHeading}>Account Name</Text>
                <Text style={styles.cardHint}>
                  Update the name shown across chat, home, and household experiences.
                </Text>
                {profileError ? <Text style={styles.errorText}>{profileError}</Text> : null}
                {profileLoading ? (
                  <View style={styles.inlineLoading}>
                    <ActivityIndicator color="#2a8f78" />
                    <Text style={styles.inlineLoadingText}>Loading account...</Text>
                  </View>
                ) : (
                  <View style={{ gap: 12 }}>
                    <TextInput
                      style={styles.input}
                      placeholder="Your name"
                      autoCapitalize="words"
                      value={nameInput}
                      onChangeText={setNameInput}
                      editable={!nameBusy}
                    />
                    <Pressable
                      style={[
                        styles.primaryButton,
                        (nameBusy || disableNameSave) && styles.primaryButtonDisabled,
                      ]}
                      onPress={handleSaveAccountName}
                      disabled={nameBusy || disableNameSave}
                      accessibilityRole="button"
                    >
                      <Text style={styles.primaryButtonText}>
                        {nameBusy ? "Saving..." : "Save Name"}
                      </Text>
                    </Pressable>
                  </View>
                )}
              </View>

              <View style={styles.card}>
                <Text style={styles.cardHeading}>Account</Text>
                <Text style={styles.cardHint}>
                  Sign out of your account on this device. You can log back in at any time.
                </Text>
                <Pressable
                  style={styles.logoutButton}
                  onPress={handleLogout}
                  accessibilityRole="button"
                >
                  <FontAwesome name="sign-out" size={16} color="#fff" />
                  <Text style={styles.logoutText}>Log out</Text>
                </Pressable>
                <View style={styles.divider} />
                <Text style={styles.cardHint}>
                  Delete your account to permanently remove your households, inventory items, barcode
                  categories, recipes, and invites. This cannot be undone.
                </Text>
                <Pressable
                  style={[styles.deleteButton, deleteBusy && styles.deleteButtonDisabled]}
                  onPress={handleDeleteAccount}
                  disabled={deleteBusy}
                  accessibilityRole="button"
                >
                  <FontAwesome name="trash" size={16} color="#fff" />
                  <Text style={styles.deleteText}>
                    {deleteBusy ? "Deleting..." : "Delete Account"}
                  </Text>
                </Pressable>
              </View>
            </View>
          ) : null}
        </View>
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f1fbf5" },
  scrollContent: { paddingBottom: 40 },
  loadingContainer: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "#f1fbf5",
  },
  headerGradient: {
    paddingTop: 60,
    paddingBottom: 32,
    paddingHorizontal: 20,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  headerTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  headerTitle: { fontSize: 24, fontWeight: "700", color: "#ffffff" },
  headerSubtitle: {
    marginTop: 6,
    fontSize: 14,
    color: "#e4faf1",
  },
  content: {
    paddingHorizontal: 20,
    paddingTop: 24,
    gap: SECTION_SPACING,
  },
  toggleSection: { gap: SECTION_SPACING },
  toggleButton: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#ffffff",
    borderRadius: 18,
    paddingHorizontal: 18,
    paddingVertical: 14,
    shadowColor: "#0f4339",
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 10,
    elevation: 2,
  },
  toggleLabel: { fontSize: 15, fontWeight: "700", color: "#0f4339" },
  sectionContent: { marginTop: 12, gap: SECTION_SPACING },
  card: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    paddingHorizontal: 18,
    paddingVertical: 20,
    gap: 16,
    shadowColor: "#0f4339",
    shadowOpacity: 0.08,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 12,
    elevation: 3,
  },
  cardHeading: { fontSize: 16, fontWeight: "700", color: "#0f4339" },
  cardHint: { fontSize: 13, color: "#4c6b61" },
  detailLabel: { fontSize: 12, color: "#4c6b61", fontWeight: "600" },
  detailValue: { fontSize: 16, color: "#0f4339", fontWeight: "700" },
  detailValueMuted: { fontSize: 14, color: "#4c6b61" },
  detailHint: { fontSize: 12, color: "#4c6b61" },
  inlineLoading: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  inlineLoadingText: { fontSize: 13, color: "#4c6b61" },
  errorText: { color: "#b91c1c", fontSize: 13, fontWeight: "600" },
  inviteRow: { flexDirection: "row", alignItems: "center", gap: 10 },
  inviteInput: {
    flex: 1,
    borderRadius: 14,
    backgroundColor: "#e8f6f0",
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#0f4339",
  },
  inviteButton: {
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 14,
    backgroundColor: "#2a8f78",
  },
  inviteButtonDisabled: { opacity: 0.6 },
  inviteButtonText: { color: "#ffffff", fontWeight: "700", fontSize: 13 },
  input: {
    borderRadius: 14,
    backgroundColor: "#e8f6f0",
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#0f4339",
  },
  primaryButton: {
    marginTop: 4,
    backgroundColor: "#2a8f78",
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center",
  },
  primaryButtonDisabled: { opacity: 0.6 },
  primaryButtonText: { color: "#ffffff", fontWeight: "700", fontSize: 14 },
  dangerButton: {
    marginTop: 4,
    backgroundColor: "#b91c1c",
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center",
  },
  dangerButtonDisabled: { opacity: 0.6 },
  dangerButtonText: { color: "#ffffff", fontWeight: "700", fontSize: 14 },
  logoutButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#e74c3c",
    paddingVertical: 14,
    borderRadius: 16,
    justifyContent: "center",
  },
  logoutText: { color: "#fff", fontWeight: "700", fontSize: 15 },
  divider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: "#e3efea",
  },
  deleteButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    backgroundColor: "#991b1b",
    paddingVertical: 14,
    borderRadius: 16,
    justifyContent: "center",
  },
  deleteButtonDisabled: { opacity: 0.6 },
  deleteText: { color: "#fff", fontWeight: "700", fontSize: 15 },
});
