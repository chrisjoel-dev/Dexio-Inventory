import {
  apiGetUserProfile,
  apiSaveOnboarding,
  type OnboardingForm,
} from "@/services/api";
import { getSession } from "@/services/session";
import { FontAwesome } from "@expo/vector-icons";
import DateTimePicker, {
  DateTimePickerAndroid,
  DateTimePickerEvent,
} from "@react-native-community/datetimepicker";
import { useRouter } from "expo-router";
import React, {
  useCallback,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  ActivityIndicator,
  Alert,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  ToastAndroid,
  View,
} from "react-native";

const PERSONAL_FORM_DEFAULT: OnboardingForm = {
  dietStyles: [],
  allergies: [],
  appliances: [],
  measurement: "US",
  nudgesOn: true,
  nudgeLead: "1 week",
};

const DIET_OPTIONS = [
  "Omnivore",
  "Vegetarian",
  "Vegan",
  "Pescatarian",
  "Halal",
  "Kosher",
  "Gluten-free",
  "Dairy-free",
  "Low-carb",
] as const;

const ALLERGY_OPTIONS = [
  "Peanut",
  "Tree nuts",
  "Dairy",
  "Egg",
  "Gluten",
  "Soy",
  "Fish",
  "Shellfish",
  "Sesame",
] as const;

const APPLIANCE_OPTIONS = [
  "Oven",
  "Stovetop",
  "Microwave",
  "Air fryer",
  "Pressure cooker (Instant Pot)",
  "Slow cooker",
  "Blender",
  "Toaster oven",
  "Grill",
] as const;

const SKILL_OPTIONS = ["Beginner", "Intermediate", "Advanced"] as const;
const GOAL_OPTIONS = ["Lose weight", "Maintain", "Gain weight", "Performance", "None"] as const;
const ACTIVITY_OPTIONS = ["Sedentary", "Light", "Moderate", "Active", "Very active"] as const;
const NUDGE_LEAD_OPTIONS = ["Same day", "1 day", "3 days", "1 week", "2 weeks"] as const;
const CONSENT_OPTIONS = ["Yes", "No"] as const;

const MEASUREMENT_OPTIONS = [
  { key: "US" as const, label: "US (lbs, ft/in)" },
  { key: "Metric" as const, label: "Metric (kg, cm)" },
];

const parseISODate = (value?: string | null): Date | null => {
  if (!value) return null;
  const [year, month, day] = value.split("-").map((part) => Number.parseInt(part, 10));
  if (!year || !month || !day) return null;
  const date = new Date(year, month - 1, day);
  return Number.isNaN(date.getTime()) ? null : date;
};

const formatISODate = (date: Date): string => {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
};

const normalizePersonalForm = (form?: Partial<OnboardingForm> | null): OnboardingForm => {
  const toArray = (value: unknown): string[] =>
    Array.isArray(value)
      ? (value as unknown[])
          .map((entry) => {
            if (typeof entry === "string") return entry.trim();
            if (entry == null) return "";
            return String(entry).trim();
          })
          .filter(Boolean)
      : [];

  const sanitize = (value?: string | null, maxLength?: number) => {
    if (typeof value !== "string") return undefined;
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    return typeof maxLength === "number" ? trimmed.slice(0, maxLength) : trimmed;
  };

  const measurement = form?.measurement === "Metric" ? "Metric" : "US";
  const nudgesOn = typeof form?.nudgesOn === "boolean" ? form.nudgesOn : true;
  const nudgeLead =
    form?.nudgeLead && NUDGE_LEAD_OPTIONS.includes(form.nudgeLead as (typeof NUDGE_LEAD_OPTIONS)[number])
      ? form.nudgeLead
      : "1 week";
  const activity =
    form?.activity && ACTIVITY_OPTIONS.includes(form.activity as (typeof ACTIVITY_OPTIONS)[number])
      ? form.activity
      : undefined;
  const consent =
    form?.consent === "Yes" || form?.consent === "No" ? (form.consent as "Yes" | "No") : undefined;

  return {
    ...PERSONAL_FORM_DEFAULT,
    dietStyles: toArray(form?.dietStyles),
    dietOther: sanitize(form?.dietOther, 35),
    allergies: toArray(form?.allergies),
    allergyOther: sanitize(form?.allergyOther, 35),
    appliances: toArray(form?.appliances),
    applianceOther: sanitize(form?.applianceOther, 25),
    skill: sanitize(form?.skill),
    avoidIngredients: sanitize(form?.avoidIngredients, 105),
    nudgesOn,
    nudgeLead,
    measurement,
    goal: sanitize(form?.goal),
    activity,
    dob: sanitize(form?.dob, 10),
    age: sanitize(form?.age, 3),
    heightCm: sanitize(form?.heightCm, 3),
    heightFt: sanitize(form?.heightFt, 1),
    heightIn: sanitize(form?.heightIn, 2),
    weightKg: sanitize(form?.weightKg, 3),
    weightLb: sanitize(form?.weightLb, 3),
    consent,
  };
};

const PersonalChip = ({
  label,
  selected,
  onPress,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
}) => (
  <Pressable onPress={onPress} style={[styles.personalChip, selected && styles.personalChipSelected]}>
    <Text style={[styles.personalChipText, selected && styles.personalChipTextSelected]}>{label}</Text>
  </Pressable>
);

const PersonalChipRow = ({
  options,
  value,
  onChange,
  multiselect = false,
}: {
  options: readonly string[];
  value: string | string[] | undefined;
  onChange: (next: string | string[]) => void;
  multiselect?: boolean;
}) => {
  const selected = useMemo(
    () => (Array.isArray(value) ? value : value ? [value] : []),
    [value]
  );

  const toggle = (option: string) => {
    if (multiselect) {
      const set = new Set(selected);
      if (set.has(option)) {
        set.delete(option);
      } else {
        set.add(option);
      }
      onChange(Array.from(set));
    } else {
      onChange(option);
    }
  };

  return (
    <View style={styles.personalChipWrap}>
      {options.map((option) => {
        const isSelected = selected.includes(option);
        return (
          <PersonalChip
            key={option}
            label={option}
            selected={isSelected}
            onPress={() => toggle(option)}
          />
        );
      })}
    </View>
  );
};

export default function OnboardingChanges() {
  const router = useRouter();
  const [personalForm, setPersonalForm] = useState<OnboardingForm>(PERSONAL_FORM_DEFAULT);
  const [personalLoading, setPersonalLoading] = useState(true);
  const [personalSaving, setPersonalSaving] = useState(false);
  const [personalMessage, setPersonalMessage] = useState<string | null>(null);
  const [personalError, setPersonalError] = useState<string | null>(null);
  const [householdId, setHouseholdId] = useState<string | null>(null);
  const [sessionUserId, setSessionUserId] = useState<string | null>(null);
  const [iosDobPicker, setIosDobPicker] = useState<{ visible: boolean; date: Date }>({
    visible: false,
    date: new Date(),
  });

  const showToast = useCallback((message: string) => {
    if (Platform.OS === "android") {
      ToastAndroid.show(message, ToastAndroid.SHORT);
    } else {
      Alert.alert("Notice", message);
    }
  }, []);

  const refreshPersonalDetails = useCallback(async () => {
    setPersonalLoading(true);
    setPersonalError(null);
    setPersonalMessage(null);
    try {
      const sess = await getSession();
      setHouseholdId(sess.householdId || null);
      setSessionUserId(sess.userId || null);
      const res = await apiGetUserProfile();
      if (!res.ok) throw new Error(res.error);
      const { user, onboarding } = res.data;
      const normalized = normalizePersonalForm(onboarding);
      setPersonalForm(normalized);
      const resolvedHouseholdId = user.householdId || sess.householdId || null;
      const resolvedUserId = user.userId || sess.userId || null;
      setHouseholdId(resolvedHouseholdId);
      setSessionUserId(resolvedUserId);
    } catch (err: any) {
      setPersonalError(err?.message || "Unable to load personal details");
    } finally {
      setPersonalLoading(false);
    }
  }, []);

  useEffect(() => {
    void refreshPersonalDetails();
  }, [refreshPersonalDetails]);

  const applyDob = useCallback(
    (next: Date) => {
      setPersonalForm((prev) => ({
        ...prev,
        dob: formatISODate(next),
      }));
    },
    [setPersonalForm]
  );

  const openDobPicker = useCallback(() => {
    const initial = parseISODate(personalForm.dob) ?? new Date();
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        mode: "date",
        value: initial,
        onChange: (event: DateTimePickerEvent, selected?: Date) => {
          if (event.type === "set" && selected) {
            applyDob(selected);
          }
        },
      });
    } else {
      setIosDobPicker({ visible: true, date: initial });
    }
  }, [personalForm.dob, applyDob]);

  const closeIosDobPicker = useCallback(() => {
    setIosDobPicker((prev) => ({ ...prev, visible: false }));
  }, []);

  const handleSavePersonal = useCallback(async () => {
    if (personalSaving) return;
    setPersonalSaving(true);
    setPersonalMessage(null);
    setPersonalError(null);
    try {
      const session = await getSession();
      const targetHouseholdId = householdId || session.householdId;
      const targetUserId = sessionUserId || session.userId;
      if (!targetHouseholdId || !targetUserId) {
        throw new Error("Missing household information");
      }

      const sanitizeList = (input?: string[] | null) =>
        Array.isArray(input)
          ? Array.from(
              new Set(
                input
                  .map((item) => (typeof item === "string" ? item.trim() : ""))
                  .filter(Boolean)
              )
            )
          : [];

      const trimOrUndefined = (value?: string | null, maxLength?: number) => {
        if (typeof value !== "string") return undefined;
        const trimmed = value.trim();
        if (!trimmed) return undefined;
        return typeof maxLength === "number" ? trimmed.slice(0, maxLength) : trimmed;
      };

      const numericString = (value?: string | null, maxDigits?: number) => {
        if (typeof value !== "string") return undefined;
        const cleaned = value.replace(/[^\d]/g, "");
        if (!cleaned) return undefined;
        return typeof maxDigits === "number" ? cleaned.slice(0, maxDigits) : cleaned;
      };

      const submission: OnboardingForm = {
        ...personalForm,
        dietStyles: sanitizeList(personalForm.dietStyles),
        dietOther: trimOrUndefined(personalForm.dietOther, 35),
        allergies: sanitizeList(personalForm.allergies),
        allergyOther: trimOrUndefined(personalForm.allergyOther, 35),
        skill: trimOrUndefined(personalForm.skill),
        avoidIngredients: trimOrUndefined(personalForm.avoidIngredients, 105),
        appliances: sanitizeList(personalForm.appliances),
        applianceOther: trimOrUndefined(personalForm.applianceOther, 25),
        nudgesOn: personalForm.nudgesOn ?? true,
        nudgeLead:
          personalForm.nudgeLead && NUDGE_LEAD_OPTIONS.includes(personalForm.nudgeLead)
            ? personalForm.nudgeLead
            : "1 week",
        measurement: personalForm.measurement === "Metric" ? "Metric" : "US",
        goal: trimOrUndefined(personalForm.goal),
        activity:
          personalForm.activity && ACTIVITY_OPTIONS.includes(personalForm.activity)
            ? personalForm.activity
            : undefined,
        dob: trimOrUndefined(personalForm.dob, 10),
        age: numericString(personalForm.age, 3),
        heightCm: numericString(personalForm.heightCm, 3),
        heightFt: numericString(personalForm.heightFt, 1),
        heightIn: numericString(personalForm.heightIn, 2),
        weightKg: numericString(personalForm.weightKg, 3),
        weightLb: numericString(personalForm.weightLb, 3),
        consent:
          personalForm.consent === "Yes" || personalForm.consent === "No"
            ? personalForm.consent
            : undefined,
      };

      if (submission.measurement === "Metric") {
        submission.heightFt = undefined;
        submission.heightIn = undefined;
        submission.weightLb = undefined;
      } else {
        submission.heightCm = undefined;
        submission.weightKg = undefined;
      }

      const res = await apiSaveOnboarding({
        householdId: targetHouseholdId,
        userId: targetUserId,
        form: submission,
      });
      if (!res.ok) throw new Error((res as any)?.error || "Unable to save personal details");

      const normalized = normalizePersonalForm(submission);
      showToast("Personal details updated");
      setPersonalMessage("Personal details saved.");
      setPersonalForm(normalized);
    } catch (err: any) {
      const message = err?.message || "Unable to save personal details";
      setPersonalError(message);
      Alert.alert("Save failed", message);
    } finally {
      setPersonalSaving(false);
    }
  }, [
    personalSaving,
    personalForm,
    householdId,
    sessionUserId,
    showToast,
  ]);

  return (
    <>
      <ScrollView style={styles.container} contentInsetAdjustmentBehavior="automatic">
      <View style={styles.header}>
        <Pressable
          onPress={() => router.back()}
          accessibilityRole="button"
          hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
        >
          <FontAwesome name="chevron-left" size={18} color="#0f4339" />
        </Pressable>
        <Text style={styles.headerTitle}>Personal Details</Text>
        <View style={{ width: 18 }} />
      </View>

      <View style={styles.content}>
        <Text style={styles.caption}>
          Update your dietary preferences, allergies, appliances, and personal details.
        </Text>

        <View style={styles.personalCard}>
          {personalLoading ? (
            <View style={styles.personalLoading}>
              <ActivityIndicator color="#2a8f78" />
            </View>
          ) : (
            <>
              {personalError ? (
                <View>
                  <Text style={styles.errorText}>{personalError}</Text>
                  <Pressable
                    style={[styles.personalRetryBtn, personalLoading && styles.personalRetryBtnDisabled]}
                    onPress={() => void refreshPersonalDetails()}
                    disabled={personalLoading}
                  >
                    <Text style={styles.personalRetryText}>Try again</Text>
                  </Pressable>
                </View>
              ) : null}

              <View style={styles.personalGroup}>
                <Text style={styles.personalSubheading}>Essentials</Text>
                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Diet style</Text>
                  <PersonalChipRow
                    options={DIET_OPTIONS}
                    value={personalForm.dietStyles}
                    onChange={(value) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        dietStyles: Array.isArray(value) ? value : [value],
                      }))
                    }
                    multiselect
                  />
                  <TextInput
                    style={styles.personalInput}
                    placeholder="Other (optional)"
                    value={personalForm.dietOther ?? ""}
                    onChangeText={(text) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        dietOther: text.slice(0, 35),
                      }))
                    }
                  />
                </View>

                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Allergies</Text>
                  <PersonalChipRow
                    options={ALLERGY_OPTIONS}
                    value={personalForm.allergies}
                    onChange={(value) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        allergies: Array.isArray(value) ? value : [value],
                      }))
                    }
                    multiselect
                  />
                  <TextInput
                    style={styles.personalInput}
                    placeholder="Other (optional)"
                    value={personalForm.allergyOther ?? ""}
                    onChangeText={(text) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        allergyOther: text.slice(0, 35),
                      }))
                    }
                  />
                </View>

                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Household appliances</Text>
                  <PersonalChipRow
                    options={APPLIANCE_OPTIONS}
                    value={personalForm.appliances}
                    onChange={(value) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        appliances: Array.isArray(value) ? value : [value],
                      }))
                    }
                    multiselect
                  />
                  <TextInput
                    style={styles.personalInput}
                    placeholder="Other (optional)"
                    value={personalForm.applianceOther ?? ""}
                    onChangeText={(text) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        applianceOther: text.slice(0, 25),
                      }))
                    }
                  />
                </View>
              </View>

              <View style={styles.personalDivider} />

              <View style={styles.personalGroup}>
                <Text style={styles.personalSubheading}>Preferences</Text>

                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Cooking skill</Text>
                  <PersonalChipRow
                    options={SKILL_OPTIONS}
                    value={personalForm.skill}
                    onChange={(value) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        skill: Array.isArray(value) ? value[0] : (value as string),
                      }))
                    }
                  />
                </View>

                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Ingredients to avoid</Text>
                  <TextInput
                    style={[styles.personalInput, styles.personalTextarea]}
                    multiline
                    value={personalForm.avoidIngredients ?? ""}
                    onChangeText={(text) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        avoidIngredients: text.slice(0, 105),
                      }))
                    }
                    placeholder="e.g., cilantro, mushrooms, pork"
                  />
                </View>

              </View>

              <View style={styles.personalDivider} />

              <View style={styles.personalGroup}>
                <Text style={styles.personalSubheading}>Health & Goals</Text>

                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Measurement system</Text>
                  <View style={styles.personalChipWrap}>
                    {MEASUREMENT_OPTIONS.map(({ key, label }) => {
                      const selected = personalForm.measurement === key;
                      return (
                        <PersonalChip
                          key={key}
                          label={label}
                          selected={selected}
                          onPress={() =>
                            setPersonalForm((prev) => ({
                              ...prev,
                              measurement: key,
                              ...(key === "Metric"
                                ? { heightFt: "", heightIn: "", weightLb: "" }
                                : { heightCm: "", weightKg: "" }),
                            }))
                          }
                        />
                      );
                    })}
                  </View>
                </View>

                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Primary goal</Text>
                  <PersonalChipRow
                    options={GOAL_OPTIONS}
                    value={personalForm.goal}
                    onChange={(value) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        goal: Array.isArray(value) ? value[0] : (value as string),
                      }))
                    }
                  />
                </View>

                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Activity level</Text>
                  <PersonalChipRow
                    options={ACTIVITY_OPTIONS}
                    value={personalForm.activity}
                    onChange={(value) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        activity: Array.isArray(value)
                          ? (value[0] as typeof prev.activity)
                          : (value as typeof prev.activity),
                      }))
                    }
                  />
                </View>

                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Birth date</Text>
                  <Pressable
                    style={({ pressed }) => [
                      styles.personalInputButton,
                      pressed && styles.personalInputButtonPressed,
                    ]}
                    onPress={openDobPicker}
                    accessibilityRole="button"
                  >
                    <Text
                      style={[
                        styles.personalInputValue,
                        !personalForm.dob && styles.personalInputPlaceholder,
                      ]}
                    >
                      {personalForm.dob ?? "YYYY-MM-DD"}
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.personalRow}>
                  <View style={[styles.personalField, styles.personalInputHalf]}>
                    <Text style={styles.personalLabel}>Age</Text>
                    <TextInput
                      style={styles.personalInput}
                      placeholder="Years"
                      keyboardType="number-pad"
                      value={personalForm.age ?? ""}
                      onChangeText={(text) =>
                        setPersonalForm((prev) => ({
                          ...prev,
                          age: text.replace(/[^\d]/g, "").slice(0, 3),
                        }))
                      }
                    />
                  </View>
                  <View style={[styles.personalField, styles.personalInputHalf]}>
                    <Text style={styles.personalLabel}>Weight</Text>
                    <TextInput
                      style={styles.personalInput}
                      placeholder={personalForm.measurement === "Metric" ? "kg" : "lb"}
                      keyboardType="number-pad"
                      value={
                        personalForm.measurement === "Metric"
                          ? personalForm.weightKg ?? ""
                          : personalForm.weightLb ?? ""
                      }
                      onChangeText={(text) =>
                        setPersonalForm((prev) => ({
                          ...prev,
                          ...(personalForm.measurement === "Metric"
                            ? { weightKg: text.replace(/[^\d]/g, "").slice(0, 3) }
                            : { weightLb: text.replace(/[^\d]/g, "").slice(0, 3) }),
                        }))
                      }
                    />
                  </View>
                </View>

                <View style={styles.personalRow}>
                  {personalForm.measurement === "Metric" ? (
                    <View style={[styles.personalField, { flex: 1 }]}>
                      <Text style={styles.personalLabel}>Height (cm)</Text>
                      <TextInput
                        style={styles.personalInput}
                        keyboardType="number-pad"
                        value={personalForm.heightCm ?? ""}
                        onChangeText={(text) =>
                          setPersonalForm((prev) => ({
                            ...prev,
                            heightCm: text.replace(/[^\d]/g, "").slice(0, 3),
                          }))
                        }
                      />
                    </View>
                  ) : (
                    <>
                      <View style={[styles.personalField, { flex: 1 }]}>
                        <Text style={styles.personalLabel}>Height (ft)</Text>
                        <TextInput
                          style={styles.personalInput}
                          keyboardType="number-pad"
                          value={personalForm.heightFt ?? ""}
                          onChangeText={(text) =>
                            setPersonalForm((prev) => ({
                              ...prev,
                              heightFt: text.replace(/[^\d]/g, "").slice(0, 1),
                            }))
                          }
                        />
                      </View>
                      <View style={[styles.personalField, { flex: 1 }]}>
                        <Text style={styles.personalLabel}>Height (in)</Text>
                        <TextInput
                          style={styles.personalInput}
                          keyboardType="number-pad"
                          value={personalForm.heightIn ?? ""}
                          onChangeText={(text) =>
                            setPersonalForm((prev) => ({
                              ...prev,
                              heightIn: text.replace(/[^\d]/g, "").slice(0, 2),
                            }))
                          }
                        />
                      </View>
                    </>
                  )}
                </View>

                <View style={styles.personalField}>
                  <Text style={styles.personalLabel}>Privacy & Consent</Text>
                  <Text style={styles.personalHint}>
                    Allow us to use everything in this form—preferences, allergies, goals—to tailor
                    nutrition guidance and improve our AI and company demographics.
                  </Text>
                  <PersonalChipRow
                    options={CONSENT_OPTIONS}
                    value={personalForm.consent}
                    onChange={(value) =>
                      setPersonalForm((prev) => ({
                        ...prev,
                        consent: Array.isArray(value) ? (value[0] as "Yes" | "No") : (value as "Yes" | "No"),
                      }))
                    }
                  />
                </View>
              </View>

              <Pressable
                style={[styles.personalSaveButton, personalSaving && styles.personalSaveButtonDisabled]}
                onPress={handleSavePersonal}
                disabled={personalSaving}
              >
                <Text style={styles.personalSaveButtonText}>
                  {personalSaving ? "Saving..." : "Save Personal Details"}
                </Text>
              </Pressable>
              {personalMessage ? <Text style={styles.personalFeedback}>{personalMessage}</Text> : null}
            </>
          )}
        </View>
      </View>
    </ScrollView>

    {Platform.OS === "ios" ? (
      <Modal
        visible={iosDobPicker.visible}
        transparent
        animationType="fade"
        onRequestClose={closeIosDobPicker}
      >
        <View style={styles.pickerModalOverlay}>
          <Pressable style={styles.pickerModalBackdrop} onPress={closeIosDobPicker} />
          <View style={styles.pickerModalCard}>
            <Text style={styles.pickerModalTitle}>Select birth date</Text>

            <DateTimePicker
              mode="date"
              display="inline"
              value={iosDobPicker.date}
              onChange={(_: DateTimePickerEvent, selected?: Date) => {
                if (selected) {
                  setIosDobPicker((prev) => ({ ...prev, date: selected }));
                }
              }}
            />

            <View style={styles.pickerModalActions}>
              <Pressable onPress={closeIosDobPicker} style={styles.pickerModalButton}>
                <Text style={styles.pickerModalButtonText}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  applyDob(iosDobPicker.date);
                  closeIosDobPicker();
                }}
                style={[styles.pickerModalButton, styles.pickerModalButtonPrimary]}
              >
                <Text style={[styles.pickerModalButtonText, styles.pickerModalButtonPrimaryText]}>Set</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f1fbf5" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingTop: 60,
    paddingBottom: 24,
    backgroundColor: "#f1fbf5",
  },
  headerTitle: { fontSize: 22, fontWeight: "700", color: "#0f4339" },
  content: { paddingHorizontal: 20, paddingBottom: 48, gap: 16 },
  caption: { fontSize: 13, color: "#4c6b61" },

  personalCard: {
    backgroundColor: "#ffffff",
    borderRadius: 20,
    padding: 18,
    gap: 18,
    shadowColor: "#0f4339",
    shadowOpacity: 0.08,
    shadowOffset: { width: 0, height: 6 },
    shadowRadius: 12,
    elevation: 3,
  },
  personalLoading: {
    paddingVertical: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  personalGroup: { gap: 16 },
  personalSubheading: { fontSize: 15, fontWeight: "700", color: "#0f4339" },
  personalField: { gap: 10 },
  personalLabel: { fontSize: 13, fontWeight: "600", color: "#0f4339" },
  personalInput: {
    backgroundColor: "#e8f6f0",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#0f4339",
  },
  personalInputButton: {
    backgroundColor: "#e8f6f0",
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  personalInputButtonPressed: { backgroundColor: "#d9ede4" },
  personalInputValue: { fontSize: 14, color: "#0f4339" },
  personalInputPlaceholder: { color: "#6b877c" },
  personalTextarea: { minHeight: 72, textAlignVertical: "top" },
  personalChipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  personalChip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
    backgroundColor: "#e6f5ef",
  },
  personalChipSelected: { backgroundColor: "#2a8f78" },
  personalChipText: { fontSize: 13, fontWeight: "600", color: "#0f4339" },
  personalChipTextSelected: { color: "#ffffff" },
  personalHint: { fontSize: 12, color: "#4c6b61" },
  personalDivider: { height: 1, backgroundColor: "#dcefe7" },
  personalRow: { flexDirection: "row", gap: 12 },
  personalInputHalf: { flex: 1 },
  personalSaveButton: {
    marginTop: 4,
    backgroundColor: "#2a8f78",
    paddingVertical: 12,
    borderRadius: 16,
    alignItems: "center",
  },
  personalSaveButtonDisabled: { opacity: 0.6 },
  personalSaveButtonText: { color: "#ffffff", fontWeight: "700", fontSize: 14 },
  personalFeedback: { fontSize: 12, color: "#2a8f78", fontWeight: "600" },
  personalRetryBtn: {
    marginTop: 6,
    alignSelf: "flex-start",
    backgroundColor: "#e6f5ef",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  personalRetryBtnDisabled: { opacity: 0.6 },
  personalRetryText: { color: "#0f4339", fontWeight: "600" },
  errorText: { color: "#b91c1c", fontSize: 13, fontWeight: "600" },
  pickerModalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.35)",
    justifyContent: "flex-end",
  },
  pickerModalBackdrop: { ...StyleSheet.absoluteFillObject },
  pickerModalCard: {
    backgroundColor: "#ffffff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 20,
    gap: 16,
  },
  pickerModalTitle: { fontSize: 16, fontWeight: "700", color: "#0f4339" },
  pickerModalActions: { flexDirection: "row", justifyContent: "flex-end", gap: 12 },
  pickerModalButton: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "#e8f6f0",
  },
  pickerModalButtonPrimary: { backgroundColor: "#2a8f78" },
  pickerModalButtonText: { color: "#0f4339", fontWeight: "600" },
  pickerModalButtonPrimaryText: { color: "#ffffff" },
});
