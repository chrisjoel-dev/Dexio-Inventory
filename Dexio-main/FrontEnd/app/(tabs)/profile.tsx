import {
  CADENCE_OPTIONS,
  LEAD_DAY_OPTIONS,
  labelForCadence,
  labelForLeadDays,
  type ReminderCadence,
} from "@/lib/reminderOptions";
import {
  apiFetchUserPreferences,
  apiGetMyHousehold,
  apiRemoveMember,
  apiSetPermissions,
  apiUpdateUserPreferences,
  type ApiHouseholdMember,
  type ApiHouseholdSummary,
  type ApiUserPreferences,
} from "@/services/api";
import { getSession, updateSession } from "@/services/session";
import { FontAwesome } from "@expo/vector-icons";
import { useFocusEffect } from "@react-navigation/native";
import { LinearGradient } from "expo-linear-gradient";
import { useRouter } from "expo-router";
import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  ToastAndroid,
  View,
} from "react-native";

// cspell:ignore Pressable prefs Pescatarian carb Stovetop sess

type Prefs = {
  notificationsEnabled: boolean;
  leadDays: number;
  cadence: ReminderCadence;
};

const DEFAULT_PREFS: Prefs = {
  notificationsEnabled: true,
  leadDays: 3,
  cadence: "once",
};

const mapPreferencesToState = (incoming?: ApiUserPreferences | null): Prefs => {
  if (!incoming) return { ...DEFAULT_PREFS };
  return {
    notificationsEnabled:
      typeof incoming.notificationsEnabled === "boolean"
        ? incoming.notificationsEnabled
        : DEFAULT_PREFS.notificationsEnabled,
    leadDays:
      typeof incoming.reminderDefaults?.leadDays === "number"
        ? incoming.reminderDefaults.leadDays
        : DEFAULT_PREFS.leadDays,
    cadence:
      incoming.reminderDefaults?.cadence ?? DEFAULT_PREFS.cadence,
  };
};

type PermissionKey = keyof ApiHouseholdMember["permissions"];

const PERMISSION_SWITCHES: { key: PermissionKey; label: string }[] = [
  { key: "canScan", label: "Allow barcode scanning" },
  { key: "canEdit", label: "Allow modifying existing items" },
  { key: "canAddManual", label: "Allow manual item adds" },
];
export default function ProfileScreen() {
  const router = useRouter();

  const [loading, setLoading] = useState(true);
  const [name, setName] = useState<string | undefined>(undefined);
  const [email, setEmail] = useState<string | undefined>(undefined);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [prefs, setPrefs] = useState<Prefs>(DEFAULT_PREFS);
  const [prefsLoading, setPrefsLoading] = useState(true);
  const [prefsSaving, setPrefsSaving] = useState(false);
  const [prefsDirty, setPrefsDirty] = useState(false);
  const [prefsError, setPrefsError] = useState<string | null>(null);
  const [leadPickerVisible, setLeadPickerVisible] = useState(false);
  const [cadencePickerVisible, setCadencePickerVisible] = useState(false);
  const [householdLoading, setHouseholdLoading] = useState(true);
  const [householdError, setHouseholdError] = useState<string | null>(null);
  const [householdName, setHouseholdName] = useState<string | null>(null);
  const [creatorName, setCreatorName] = useState<string | null>(null);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [members, setMembers] = useState<ApiHouseholdMember[]>([]);
  const [isCreator, setIsCreator] = useState(false);
  const [permissionBusyKey, setPermissionBusyKey] = useState<string | null>(null);
  const [removeBusyId, setRemoveBusyId] = useState<string | null>(null);
  const [householdAppliances, setHouseholdAppliances] = useState<string[]>([]);
  const [householdApplianceOther, setHouseholdApplianceOther] = useState<string | null>(null);
  const [focusNonce, setFocusNonce] = useState(0);

  const showToast = useCallback((message: string) => {
    if (Platform.OS === "android") {
      ToastAndroid.show(message, ToastAndroid.SHORT);
    } else {
      Alert.alert("Notice", message);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const sess = await getSession();
          if (!active) return;
          setName(sess.name || undefined);
          setEmail(sess.email || undefined);
          setSessionUserId(sess.userId || null);
          setHouseholdId(sess.householdId || null);
          setFocusNonce(Date.now());
        } catch {
          if (active) {
            router.replace("/(auth)/login");
          }
        }
      })();
      return () => {
        active = false;
      };
    }, [router])
  );

  const applyHouseholdSummary = useCallback(
    (summary: ApiHouseholdSummary | null) => {
      setHouseholdError(null);
      if (!summary) {
        setMembers([]);
        setCreatorName(null);
        setHouseholdName(null);
        setHouseholdId(null);
        setIsCreator(false);
        setHouseholdAppliances([]);
        setHouseholdApplianceOther(null);
        void updateSession({ householdId: "" }).catch(() => null);
        return;
      }
      const nextMembers = Array.isArray(summary.members) ? summary.members : [];
      setMembers(nextMembers);
      const creator = nextMembers.find((member) => member.isCreator);
      setCreatorName(creator?.name || creator?.email || null);
      const nextHouseholdId = summary.household?.householdId ?? null;
      setHouseholdName(summary.household?.name ?? null);
      setHouseholdId(nextHouseholdId ?? null);
      if (nextHouseholdId) {
        void updateSession({ householdId: nextHouseholdId }).catch(() => null);
      } else {
        void updateSession({ householdId: "" }).catch(() => null);
      }
      const nextAppliances = Array.isArray(summary.household?.appliances)
        ? (summary.household?.appliances as string[])
            .map((item) => (typeof item === "string" ? item.trim() : ""))
            .filter(Boolean)
        : [];
      const otherValue = summary.household?.applianceOther;
      const rawApplianceOther =
        typeof otherValue === "string" ? otherValue.trim() : "";
      setHouseholdAppliances(nextAppliances);
      setHouseholdApplianceOther(rawApplianceOther ? rawApplianceOther : null);
      const sessionEmail = email ? email.trim().toLowerCase() : null;
      const my =
        nextMembers.find((member) => {
          const memberEmail = member.email ? member.email.trim().toLowerCase() : null;
          if (sessionUserId && (member.appUserId === sessionUserId || member.userMongoId === sessionUserId)) {
            return true;
          }
          if (sessionEmail && memberEmail && sessionEmail === memberEmail) {
            return true;
          }
          return false;
        }) || null;
      setIsCreator(!!my?.isCreator);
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

  useEffect(() => {
    let mounted = true;
    (async () => {
      try {
        const sess = await getSession();
        if (!mounted) return;
        setName(sess.name || undefined);
        setEmail(sess.email || undefined);
        setSessionUserId(sess.userId || null);
        setHouseholdId(sess.householdId || null);
        const sessionPrefs = mapPreferencesToState(sess.preferences as ApiUserPreferences | undefined);
        setPrefs(sessionPrefs);
        setPrefsDirty(false);
        setPrefsError(null);
        setHouseholdLoading(true);
        setHouseholdError(null);
      } catch {
        router.replace("/(auth)/login");
      } finally {
        if (mounted) {
          setLoading(false);
        }
      }
    })();
    return () => {
      mounted = false;
    };
  }, [router]);

  useEffect(() => {
    if (!sessionUserId) return;
    let active = true;
    setPrefsLoading(true);
    setPrefsError(null);
    apiFetchUserPreferences()
      .then((data) => {
        if (!active) return;
        const mapped = mapPreferencesToState(data);
        setPrefs(mapped);
        setPrefsDirty(false);
        setPrefsError(null);
        void updateSession({ preferences: data }).catch(() => null);
      })
      .catch((err: any) => {
        if (!active) return;
        setPrefsError(err?.message || "Unable to load notification preferences.");
      })
      .finally(() => {
        if (active) setPrefsLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionUserId, focusNonce]);

  useEffect(() => {
    if (!sessionUserId) return;
    let active = true;
    setHouseholdLoading(true);
    setHouseholdError(null);
    refreshHousehold()
      .catch((err: any) => {
        if (!active) return;
        setHouseholdError(err?.message || "Unable to load household");
      })
      .finally(() => {
        if (active) setHouseholdLoading(false);
      });
    return () => {
      active = false;
    };
  }, [sessionUserId, refreshHousehold, focusNonce]);

  const initial = useMemo(() => {
    const src = (name && name.trim()) || (email && email.trim()) || "";
    return src ? src.charAt(0).toUpperCase() : "U";
  }, [name, email]);

  const handleTogglePermission = async (
    member: ApiHouseholdMember,
    key: PermissionKey,
    nextValue: boolean
  ) => {
    if (!member.userMongoId) {
      Alert.alert("Update failed", "Member identifier missing.");
      return;
    }
    const busyKey = `${member.userMongoId}:${key}`;
    setPermissionBusyKey(busyKey);
    setMembers((prev) =>
      prev.map((m) =>
        m.userMongoId === member.userMongoId
          ? { ...m, permissions: { ...m.permissions, [key]: nextValue } }
          : m
      )
    );
    try {
      const res = await apiSetPermissions({ targetUserId: member.userMongoId, [key]: nextValue });
      if (!res.ok) throw new Error(res.error);
      applyHouseholdSummary(res.data);
    } catch (err: any) {
      Alert.alert("Update failed", err?.message || "Unable to update permissions.");
      void refreshHousehold().catch(() => null);
    } finally {
      setPermissionBusyKey(null);
    }
  };

  const handleRemoveMember = async (member: ApiHouseholdMember) => {
    if (!member.userMongoId) {
      Alert.alert("Remove failed", "Member identifier missing.");
      return;
    }
    setRemoveBusyId(member.userMongoId);
    try {
      const res = await apiRemoveMember(member.userMongoId);
      if (!res.ok) throw new Error(res.error);
      applyHouseholdSummary(res.data);
      showToast("Member removed");
    } catch (err: any) {
      Alert.alert("Remove failed", err?.message || "Unable to remove member.");
      void refreshHousehold().catch(() => null);
    } finally {
      setRemoveBusyId(null);
    }
  };

  const handleToggleNotifications = (value: boolean) => {
    setPrefs((prev) => {
      if (prev.notificationsEnabled === value) return prev;
      setPrefsDirty(true);
      return { ...prev, notificationsEnabled: value };
    });
  };

  const handleSelectLeadDays = (value: number) => {
    setPrefs((prev) => {
      if (prev.leadDays === value) return prev;
      setPrefsDirty(true);
      return { ...prev, leadDays: value };
    });
    setLeadPickerVisible(false);
  };

  const handleSelectCadence = (value: ReminderCadence) => {
    setPrefs((prev) => {
      if (prev.cadence === value) return prev;
      setPrefsDirty(true);
      return { ...prev, cadence: value };
    });
    setCadencePickerVisible(false);
  };

  const handleSavePreferences = async () => {
    if (prefsSaving || !prefsDirty) return;
    setPrefsSaving(true);
    setPrefsError(null);
    try {
      const updated = await apiUpdateUserPreferences({
        notificationsEnabled: prefs.notificationsEnabled,
        reminderDefaults: {
          leadDays: prefs.leadDays,
          cadence: prefs.cadence,
        },
      });
      const mapped = mapPreferencesToState(updated);
      setPrefs(mapped);
      setPrefsDirty(false);
      void updateSession({ preferences: updated }).catch(() => null);
      showToast("Preferences saved");
    } catch (err: any) {
      setPrefsError(err?.message || "Unable to update preferences.");
    } finally {
      setPrefsSaving(false);
    }
  };

  const confirmRemoveMember = (member: ApiHouseholdMember) => {
    const displayName = member.name || member.email || "this member";
    Alert.alert(
      "Remove member",
      `Remove ${displayName} from your household?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Remove",
          style: "destructive",
          onPress: () => void handleRemoveMember(member),
        },
      ],
      { cancelable: true }
    );
  };

  const renderMember = ({ item }: { item: ApiHouseholdMember }) => {
    const displayName =
      item.name || item.email || item.appUserId || item.userMongoId || "Household member";
    const initialChar = displayName.charAt(0).toUpperCase();
    const isSelf =
      !!sessionUserId &&
      (item.appUserId === sessionUserId || item.userMongoId === sessionUserId);
    const canManageMember = isCreator && !item.isCreator;
    const removeBusy = removeBusyId === item.userMongoId;
    return (
      <View style={styles.memberCard}>
        <View style={styles.memberRow}>
          <View style={styles.memberAvatar}>
            <Text style={styles.memberInitial}>{initialChar}</Text>
          </View>
          <View style={styles.memberInfo}>
            <Text style={styles.memberName}>
              {displayName}
              {item.isCreator ? " (Creator)" : isSelf ? " (You)" : ""}
            </Text>
            {item.email ? <Text style={styles.memberEmail}>{item.email}</Text> : null}
          </View>
          {canManageMember ? (
            <Pressable
              style={[styles.memberRemoveBtn, removeBusy && styles.memberRemoveBtnDisabled]}
              onPress={() => confirmRemoveMember(item)}
              disabled={removeBusy}
            >
              <Text style={styles.memberRemoveText}>{removeBusy ? "Removing..." : "Remove"}</Text>
            </Pressable>
          ) : null}
        </View>
        {canManageMember ? (
          <View style={styles.permissionGroup}>
            {PERMISSION_SWITCHES.map(({ key, label }) => {
              const busy = permissionBusyKey === `${item.userMongoId}:${key}`;
              const value = !!item.permissions?.[key];
              return (
                <View key={key} style={styles.permissionRow}>
                  <Text style={styles.permissionLabel}>{label}</Text>
                  <Switch
                    value={value}
                    onValueChange={(val) => handleTogglePermission(item, key, val)}
                    disabled={busy}
                    thumbColor={value ? "#2a8f78" : "#f4f3f4"}
                    trackColor={{ false: "#d1e9df", true: "#80d0b4" }}
                  />
                </View>
              );
            })}
          </View>
        ) : null}
      </View>
    );
  };

  const creatorLabel = useMemo(() => {
    if (creatorName) return creatorName;
    if (householdName) {
      const match = householdName.match(/^(.*)'s household$/i);
      if (match && match[1]) return match[1];
      return householdName;
    }
    return "your";
  }, [creatorName, householdName]);

  const householdHeader = isCreator
    ? "Your Household Members"
    : `Part of ${creatorLabel}'s Household`;

  const leadLabel = labelForLeadDays(prefs.leadDays);
  const cadenceLabel = labelForCadence(prefs.cadence);
  const controlsDisabled = prefsLoading || prefsSaving;
  const selectorsDisabled = controlsDisabled || !prefs.notificationsEnabled;

  if (loading) {
    return (
      <View style={[styles.container, { justifyContent: "center", alignItems: "center" }]}>
        <ActivityIndicator />
      </View>
    );
  }

  return (
    <ScrollView style={styles.container}>
      <LinearGradient colors={["#0a5a51", "#2a8f78", "#6bd5a1"]} style={styles.headerGradient}>
        <View style={styles.headerRow}>
          <Text style={styles.headerTitle}>Profile</Text>
          <Pressable onPress={() => router.push("/settings")} accessibilityRole="button" hitSlop={12}>
            <FontAwesome name="cog" size={22} color="#ffffff" />
          </Pressable>
        </View>

        <View style={styles.profileCard}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText}>{initial}</Text>
          </View>
          <Text style={styles.profileName}>{name || "Unnamed User"}</Text>
          <Text style={styles.profileEmail}>{email || "no-email@unknown"}</Text>
        </View>
      </LinearGradient>

      <View style={styles.content}>
        <View style={styles.section}>
          <Pressable
            style={styles.preferenceCard}
            onPress={() => router.push("/OnboardingChanges")}
            accessibilityRole="button"
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <View style={styles.personalLinkRow}>
              <View>
                <Text style={styles.preferenceLabel}>Personal Details</Text>
                <Text style={styles.personalLinkHint}>
                  Manage diet, allergies, appliances, and personal details
                </Text>
              </View>
              <FontAwesome name="chevron-right" size={16} color="#0f4339" />
            </View>
          </Pressable>
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>{householdHeader}</Text>
          {householdId ? (
            <Text style={styles.householdIdLabel}>Household ID: {householdId}</Text>
          ) : null}
          {householdError ? <Text style={styles.errorText}>{householdError}</Text> : null}
          {householdLoading ? (
            <View style={styles.memberLoadingCard}>
              <ActivityIndicator color="#2a8f78" />
            </View>
          ) : (
            <>
              <FlatList
                data={members}
                keyExtractor={(item, index) =>
                  item.userMongoId || item.appUserId || String(index)
                }
                renderItem={renderMember}
                scrollEnabled={false}
                contentContainerStyle={styles.memberList}
                ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
                ListEmptyComponent={
                  <View style={styles.memberCard}>
                    <Text style={styles.memberEmpty}>No household members yet.</Text>
                  </View>
                }
              />

              {isCreator ? (
                <View style={styles.formCard}>
                  <Text style={styles.cardTitle}>Household Appliances</Text>
                  {householdAppliances.length ? (
                    <View style={styles.applianceChipWrap}>
                      {householdAppliances.map((item) => (
                        <View key={item} style={styles.applianceChip}>
                          <Text style={styles.applianceChipText}>{item}</Text>
                        </View>
                      ))}
                    </View>
                  ) : (
                    <Text style={styles.formHint}>No appliances saved yet.</Text>
                  )}
                  {householdApplianceOther ? (
                    <View style={{ gap: 4 }}>
                      <Text style={styles.formHintLabel}>Other appliances</Text>
                      <Text style={styles.formHint}>{householdApplianceOther}</Text>
                    </View>
                  ) : null}
                  <Text style={styles.formHint}>Update this list under Personal Details.</Text>
                </View>
              ) : null}

            </>
          )}
        </View>

        <View style={styles.section}>
          <Text style={styles.sectionTitle}>Notifications</Text>
          <View style={styles.preferenceCard}>
            <View style={styles.preferenceRow}>
              <View>
                <Text style={styles.preferenceLabel}>Notifications</Text>
                <Text style={styles.preferenceHint}>Receive reminders and updates</Text>
              </View>
              <Switch
                value={prefs.notificationsEnabled}
                onValueChange={handleToggleNotifications}
                disabled={controlsDisabled}
                thumbColor={prefs.notificationsEnabled ? "#2a8f78" : "#f4f3f4"}
                trackColor={{ false: "#cde5dc", true: "#80d0b4" }}
              />
            </View>

            <View
              style={[
                styles.preferenceOptionWrapper,
                selectorsDisabled && styles.preferenceOptionWrapperDisabled,
              ]}
            >
              <Pressable
                onPress={() => setLeadPickerVisible(true)}
                disabled={selectorsDisabled}
                style={({ pressed }) => [
                  styles.preferenceOptionButton,
                  pressed && !selectorsDisabled ? styles.preferenceOptionButtonPressed : null,
                ]}
              >
                <View style={styles.preferenceOptionCopy}>
                  <Text style={styles.preferenceOptionTitle}>When to notify</Text>
                  <Text style={styles.preferenceOptionSubtitle}>
                    How soon before an item expires should we alert you?
                  </Text>
                </View>
                <Text style={styles.preferenceOptionValue}>{leadLabel}</Text>
              </Pressable>
            </View>

            <View
              style={[
                styles.preferenceOptionWrapper,
                selectorsDisabled && styles.preferenceOptionWrapperDisabled,
              ]}
            >
              <Pressable
                onPress={() => setCadencePickerVisible(true)}
                disabled={selectorsDisabled}
                style={({ pressed }) => [
                  styles.preferenceOptionButton,
                  pressed && !selectorsDisabled ? styles.preferenceOptionButtonPressed : null,
                ]}
              >
                <View style={styles.preferenceOptionCopy}>
                  <Text style={styles.preferenceOptionTitle}>How often</Text>
                  <Text style={styles.preferenceOptionSubtitle}>
                    If you choose 1 week, how often should reminders repeat?
                  </Text>
                </View>
                <Text style={styles.preferenceOptionValue}>{cadenceLabel}</Text>
              </Pressable>
            </View>

            {prefsError ? <Text style={styles.preferenceError}>{prefsError}</Text> : null}

            <Pressable
              onPress={handleSavePreferences}
              disabled={!prefsDirty || prefsSaving}
              style={({ pressed }) => [
                styles.preferenceSaveButton,
                (!prefsDirty || prefsSaving) && styles.preferenceSaveButtonDisabled,
                pressed && prefsDirty && !prefsSaving ? styles.preferenceSaveButtonPressed : null,
              ]}
            >
              {prefsSaving ? (
                <ActivityIndicator color="#ffffff" />
              ) : (
                <Text style={styles.preferenceSaveButtonText}>
                  {prefsDirty ? "Save changes" : "Saved"}
                </Text>
              )}
            </Pressable>
            {prefsLoading ? <ActivityIndicator style={styles.preferenceLoadingIndicator} /> : null}
          </View>
        </View>

      </View>

      <Modal
        transparent
        animationType="fade"
        visible={leadPickerVisible}
        onRequestClose={() => setLeadPickerVisible(false)}
      >
        <View style={styles.prefSheetOverlay}>
          <Pressable style={styles.prefSheetBackdrop} onPress={() => setLeadPickerVisible(false)} />
          <View style={styles.prefSheetCard}>
            <Text style={styles.prefSheetTitle}>When to notify</Text>
            {LEAD_DAY_OPTIONS.map((option) => {
              const active = option.value === prefs.leadDays;
              return (
                <Pressable
                  key={option.value}
                  style={[styles.prefSheetOption, active && styles.prefSheetOptionActive]}
                  onPress={() => handleSelectLeadDays(option.value)}
                >
                  <Text
                    style={[
                      styles.prefSheetOptionText,
                      active && styles.prefSheetOptionTextActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable style={styles.prefSheetCancel} onPress={() => setLeadPickerVisible(false)}>
              <Text style={styles.prefSheetCancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>

      <Modal
        transparent
        animationType="fade"
        visible={cadencePickerVisible}
        onRequestClose={() => setCadencePickerVisible(false)}
      >
        <View style={styles.prefSheetOverlay}>
          <Pressable
            style={styles.prefSheetBackdrop}
            onPress={() => setCadencePickerVisible(false)}
          />
          <View style={styles.prefSheetCard}>
            <Text style={styles.prefSheetTitle}>How often</Text>
            {CADENCE_OPTIONS.map((option) => {
              const active = option.value === prefs.cadence;
              return (
                <Pressable
                  key={option.value}
                  style={[styles.prefSheetOption, active && styles.prefSheetOptionActive]}
                  onPress={() => handleSelectCadence(option.value)}
                >
                  <Text
                    style={[
                      styles.prefSheetOptionText,
                      active && styles.prefSheetOptionTextActive,
                    ]}
                  >
                    {option.label}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              style={styles.prefSheetCancel}
              onPress={() => setCadencePickerVisible(false)}
            >
              <Text style={styles.prefSheetCancelText}>Cancel</Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f1fbf5" },

  headerGradient: {
    paddingTop: 60,
    paddingBottom: 32,
    paddingHorizontal: 20,
    borderBottomLeftRadius: 28,
    borderBottomRightRadius: 28,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginBottom: 24,
  },
  headerTitle: { fontSize: 24, fontWeight: "700", color: "#ffffff" },
  profileCard: {
    alignItems: "center",
    backgroundColor: "rgba(255,255,255,0.15)",
    borderRadius: 24,
    paddingVertical: 24,
    paddingHorizontal: 16,
    gap: 8,
  },
  avatar: {
    width: 90,
    height: 90,
    borderRadius: 45,
    backgroundColor: "rgba(255,255,255,0.25)",
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 6,
  },
  avatarText: { fontSize: 34, fontWeight: "800", color: "#0a5a51" },
  profileName: { fontSize: 20, fontWeight: "700", color: "#ffffff" },
  profileEmail: { fontSize: 14, color: "#e4faf1" },

  personalLinkRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  personalLinkHint: { fontSize: 13, color: "#4c6b61", marginTop: 4 },

  content: { paddingHorizontal: 20, paddingTop: 24, paddingBottom: 40, gap: 24 },
  section: { gap: 12 },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: "#0f4339" },
  errorText: { color: "#b91c1c", fontSize: 13, fontWeight: "600" },
  householdIdLabel: { fontSize: 13, color: "#4c6b61" },
  memberLoadingCard: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    paddingVertical: 24,
    alignItems: "center",
    justifyContent: "center",
    shadowColor: "#0f4339",
    shadowOpacity: 0.05,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 10,
    elevation: 2,
  },
  memberList: { paddingVertical: 4 },
  memberCard: {
    backgroundColor: "#ffffff",
    borderRadius: 18,
    padding: 16,
    shadowColor: "#0f4339",
    shadowOpacity: 0.06,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 10,
    elevation: 2,
  },
  memberRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  memberAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: "#e6f5ef",
    alignItems: "center",
    justifyContent: "center",
  },
  memberInitial: { fontSize: 18, fontWeight: "700", color: "#0a5a51" },
  memberInfo: { flex: 1, gap: 2 },
  memberName: { fontSize: 15, fontWeight: "600", color: "#0f4339" },
  memberEmail: { fontSize: 13, color: "#4c6b61" },
  memberRemoveBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 14,
    backgroundColor: "#f9e2e2",
  },
  memberRemoveBtnDisabled: { opacity: 0.6 },
  memberRemoveText: { fontSize: 13, fontWeight: "600", color: "#b91c1c" },
  permissionGroup: { marginTop: 12, gap: 10 },
  permissionRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 4,
  },
  permissionLabel: { fontSize: 13, color: "#0f4339", flex: 1, marginRight: 12, fontWeight: "600" },
  memberEmpty: { textAlign: "center", color: "#4c6b61", fontSize: 14 },
  formCard: {
    marginTop: 16,
    backgroundColor: "#ffffff",
    borderRadius: 18,
    padding: 16,
    gap: 12,
    shadowColor: "#0f4339",
    shadowOpacity: 0.05,
    shadowOffset: { width: 0, height: 4 },
    shadowRadius: 10,
    elevation: 2,
  },
  cardTitle: { fontSize: 15, fontWeight: "700", color: "#0f4339" },
  formHint: { fontSize: 12, color: "#4c6b61" },
  formHintLabel: { fontSize: 12, color: "#0f4339", fontWeight: "600" },
  applianceChipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  applianceChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    backgroundColor: "#e6f5ef",
  },
  applianceChipText: { color: "#0f4339", fontWeight: "600", fontSize: 13 },
  preferenceCard: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    paddingHorizontal: 16,
    paddingVertical: 18,
    shadowColor: "#0f4339",
    shadowOpacity: 0.08,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 12,
    elevation: 3,
  },
  preferenceRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
  },
  preferenceLabel: { fontSize: 16, fontWeight: "600", color: "#0f4339" },
  preferenceHint: { fontSize: 13, color: "#4c6b61", marginTop: 4 },
  preferenceOptionWrapper: { marginTop: 18 },
  preferenceOptionWrapperDisabled: { opacity: 0.5 },
  preferenceOptionButton: {
    backgroundColor: "#e8f6f0",
    borderRadius: 16,
    paddingHorizontal: 14,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 16,
  },
  preferenceOptionButtonPressed: { backgroundColor: "#d5ede4" },
  preferenceOptionCopy: { flex: 1, gap: 6 },
  preferenceOptionTitle: { fontSize: 14, fontWeight: "600", color: "#0f4339" },
  preferenceOptionSubtitle: { fontSize: 12, color: "#4c6b61" },
  preferenceOptionValue: { fontSize: 14, fontWeight: "700", color: "#0f4339" },
  preferenceError: { marginTop: 12, color: "#b91c1c", fontSize: 13, fontWeight: "600" },
  preferenceSaveButton: {
    marginTop: 18,
    backgroundColor: "#2a8f78",
    borderRadius: 16,
    paddingVertical: 12,
    alignItems: "center",
  },
  preferenceSaveButtonDisabled: { opacity: 0.6 },
  preferenceSaveButtonPressed: { backgroundColor: "#247c67" },
  preferenceSaveButtonText: { color: "#ffffff", fontWeight: "700", fontSize: 15 },
  preferenceLoadingIndicator: { marginTop: 16 },
  prefSheetOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.35)",
    justifyContent: "flex-end",
  },
  prefSheetBackdrop: { ...StyleSheet.absoluteFillObject },
  prefSheetCard: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: 20,
    paddingTop: 20,
    paddingBottom: 24,
    gap: 12,
  },
  prefSheetTitle: { fontSize: 16, fontWeight: "700", color: "#0f4339", textAlign: "center" },
  prefSheetOption: {
    paddingVertical: 12,
    paddingHorizontal: 8,
    borderRadius: 12,
    alignItems: "center",
  },
  prefSheetOptionActive: { backgroundColor: "#e6f5ef" },
  prefSheetOptionText: { fontSize: 14, color: "#0f4339", fontWeight: "600" },
  prefSheetOptionTextActive: { color: "#0a5a51" },
  prefSheetCancel: {
    marginTop: 6,
    backgroundColor: "#e8f6f0",
    paddingVertical: 12,
    borderRadius: 14,
    alignItems: "center",
  },
  prefSheetCancelText: { fontSize: 14, fontWeight: "700", color: "#0f4339" },

});
