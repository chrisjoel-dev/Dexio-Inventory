import DateTimePicker, {
  DateTimePickerAndroid,
  DateTimePickerEvent,
} from "@react-native-community/datetimepicker";
import { router } from "expo-router";
import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";

import { apiFetchUserPreferences, apiSaveOnboarding, apiUpdateUserPreferences } from "@/services/api";
import { getSession, updateSession } from "@/services/session";
import {
  CADENCE_OPTIONS,
  LEAD_DAY_OPTIONS,
  labelForLeadDays,
  type ReminderCadence,
} from "@/lib/reminderOptions";


/* ---------------- Progress Pills (full-width, equal segments) ---------------- */

const PillProgress = ({ step }: { step: 1 | 2 | 3 }) => {
  const items = [1, 2, 3] as const;
  return (
    <View style={styles.progressRow}>
      {items.map((n) => {
        const active = n <= step;
        return (
          <View
            key={n}
            style={[styles.pillSegment, active ? styles.pillActive : styles.pillInactive]}
          >
            <Text
              style={[
                styles.pillText,
                active ? styles.pillTextActive : styles.pillTextInactive,
              ]}
            >
              {n}
            </Text>
          </View>
        );
      })}
    </View>
  );
};

/* ---------------- Small UI helpers ---------------- */

const Chip = ({
  label,
  selected,
  onPress,
  disabled = false,
}: {
  label: string;
  selected: boolean;
  onPress: () => void;
  disabled?: boolean;
}) => (
  <Pressable
    onPress={disabled ? undefined : onPress}
    disabled={disabled}
    style={[styles.chip, selected && styles.chipSelected, disabled && styles.chipDisabled]}
  >
    <Text
      style={[
        styles.chipText,
        selected && styles.chipTextSelected,
        disabled && styles.chipTextDisabled,
      ]}
    >
      {label}
    </Text>
  </Pressable>
);

const ChipRow = ({
  options,
  value,
  onChange,
  multiselect = false,
  disabled = false,
}: {
  options: string[];
  value: string | string[] | undefined;
  onChange: (v: string | string[]) => void;
  multiselect?: boolean;
  disabled?: boolean;
}) => {
  const selected = useMemo(
    () => (Array.isArray(value) ? value : ([value].filter(Boolean) as string[])),
    [value]
  );
  const toggle = (opt: string) => {
    if (disabled) return;
    if (multiselect) {
      const next = selected.includes(opt)
        ? selected.filter((x) => x !== opt)
        : [...selected, opt];
      onChange(next);
    } else {
      onChange(opt);
    }
  };
  return (
    <View style={styles.chipWrap}>
      {options.map((opt) => (
        <Chip
          key={opt}
          label={opt}
          selected={selected.includes(opt)}
          onPress={() => toggle(opt)}
          disabled={disabled}
        />
      ))}
    </View>
  );
};

const Section = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <View style={{ marginBottom: 22 }}>
    <Text style={styles.sectionTitle}>{title}</Text>
    <View style={{ gap: 12 }}>{children}</View>
  </View>
);

/* ---------------- Types & constants ---------------- */

type Measurement = "US" | "Metric";
type Skill = "Beginner" | "Intermediate" | "Advanced";
type Goal = "Lose weight" | "Maintain" | "Gain weight" | "Performance" | "None";
type Activity = "Sedentary" | "Light" | "Moderate" | "Active" | "Very active";
type FormState = {
  /* Step 1 — Essentials */
  dietStyles: string[];
  dietOther?: string;
  allergies: string[];
  allergyOther?: string;

  /* Step 2 — Preferences */
  skill?: Skill;
  avoidIngredients?: string;
  appliances: string[];
  applianceOther?: string;
  notificationsEnabled: boolean;
  reminderLeadDays: number;
  reminderCadence: ReminderCadence;
  nudgesOn: boolean;
  nudgeLead?: string;

  /* Step 3 — Health & Goals (Optional) */
  measurement: Measurement;
  goal?: Goal;
  activity?: Activity;
  dob?: string;
  age?: string;
  heightCm?: string;
  heightFt?: string;
  heightIn?: string;
  weightKg?: string;
  weightLb?: string;
  consent?: "Yes" | "No";
};

const DIET_STYLES = [
  "Omnivore",
  "Vegetarian",
  "Vegan",
  "Pescatarian",
  "Halal",
  "Kosher",
  "Gluten-free",
  "Dairy-free",
  "Low-carb",
];

const ALLERGIES = [
  "Peanut",
  "Tree nuts",
  "Dairy",
  "Egg",
  "Gluten",
  "Soy",
  "Fish",
  "Shellfish",
  "Sesame",
];

const APPLIANCES = [
  "Oven",
  "Stovetop",
  "Microwave",
  "Air fryer",
  "Pressure cooker (Instant Pot)",
  "Slow cooker",
  "Blender",
  "Toaster oven",
  "Grill",
];

const LEGACY_LEAD_LABELS: Record<string, number> = {
  "Same day": 0,
  "1 day": 1,
  "3 days": 3,
  "1 week": 7,
  "2 weeks": 14,
  "3 weeks": 21,
  "4 weeks": 28,
};

const LEGACY_VALUE_TO_LABEL: Record<number, string> = {
  0: "Same day",
  1: "1 day",
  3: "3 days",
  7: "1 week",
  14: "2 weeks",
};

const leadLabelFromValue = (value: number): string => {
  const option = LEAD_DAY_OPTIONS.find((opt) => opt.value === value);
  return option ? option.label : labelForLeadDays(value);
};

const leadValueFromLabel = (label?: string | null): number | null => {
  if (!label) return null;
  const option = LEAD_DAY_OPTIONS.find((opt) => opt.label === label);
  if (option) return option.value;
  return Object.prototype.hasOwnProperty.call(LEGACY_LEAD_LABELS, label)
    ? LEGACY_LEAD_LABELS[label]
    : null;
};

/* ---------------- Main screen ---------------- */

export default function OnboardingScreen() {
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [saving, setSaving] = useState(false);

  const insets = useSafeAreaInsets(); // must be inside component

  useEffect(() => {
    let active = true;
    apiFetchUserPreferences()
      .then((data) => {
        if (!active) return;
        setForm((f) => {
          const leadValue = data.reminderDefaults.leadDays;
          return {
            ...f,
            notificationsEnabled: data.notificationsEnabled,
            reminderLeadDays: leadValue,
            reminderCadence: data.reminderDefaults.cadence,
            nudgesOn: data.notificationsEnabled,
            nudgeLead: LEGACY_VALUE_TO_LABEL[leadValue] ?? leadLabelFromValue(leadValue),
          };
        });
      })
      .catch(() => null);
    return () => {
      active = false;
    };
  }, []);

  // ✅ Track keyboard and header height (used to compute offsets/padding)
  const [kbVisible, setKbVisible] = useState(false);
  const [headerH, setHeaderH] = useState(0);

  useEffect(() => {
    const show = Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hide = Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";
    const s = Keyboard.addListener(show, () => setKbVisible(true));
    const h = Keyboard.addListener(hide, () => setKbVisible(false));
    return () => {
      s.remove();
      h.remove();
    };
  }, []);

  const formatDate = (d: Date) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };

  const parseISODate = (value?: string | null): Date | null => {
    if (!value) return null;
    const parts = String(value).split("-");
    if (parts.length < 3) return null;
    const y = parseInt(parts[0], 10);
    const m = parseInt(parts[1], 10);
    const d = parseInt(parts[2], 10);
    if (!y || !m || !d) return null;
    const local = new Date(y, (m || 1) - 1, d || 1);
    return Number.isNaN(local.getTime()) ? null : local;
  };

const [form, setForm] = useState<FormState>({
  dietStyles: [],
  allergies: [],
  appliances: [],
  notificationsEnabled: true,
  reminderLeadDays: 3,
  reminderCadence: "once",
  nudgesOn: true,
  nudgeLead: labelForLeadDays(3),
  measurement: "US",
});

  // iOS DOB picker modal state
  const [iosDobPicker, setIosDobPicker] = useState<{ visible: boolean; date: Date }>({
    visible: false,
    date: parseISODate(form.dob) ?? new Date(2000, 0, 1),
  });

  const openDobPicker = () => {
    const initial = parseISODate(form.dob) ?? new Date(2000, 0, 1);
    if (Platform.OS === "web") {
      const current = form.dob ?? formatDate(initial);
      const input = typeof window !== "undefined" ? window.prompt("Enter date (YYYY-MM-DD)", current) : null;
      if (input) {
        const m = input.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (m) {
          setForm((f) => ({ ...f, dob: input.trim() }));
        } else {
          Alert.alert("Invalid date", "Use format YYYY-MM-DD");
        }
      }
      return;
    }
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        mode: "date",
        value: initial,
        onChange: (e, d) => {
          if (e.type !== "dismissed" && d) setForm((f) => ({ ...f, dob: formatDate(d) }));
        },
      });
    } else {
      setIosDobPicker({ visible: true, date: initial });
    }
  };

  const next = () => setStep((s) => (s < 3 ? ((s + 1) as 1 | 2 | 3) : s));
  const prev = () => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3) : s));

  const finish = async () => {
    setSaving(true);
    try {
      const { userId, householdId } = await getSession();

      const updatedPrefs = await apiUpdateUserPreferences({
        notificationsEnabled: form.notificationsEnabled,
        reminderDefaults: {
          leadDays: form.reminderLeadDays,
          cadence: form.reminderCadence,
        },
      });
      void updateSession({ preferences: updatedPrefs }).catch(() => null);

      const legacyLeadLabel = LEGACY_VALUE_TO_LABEL[form.reminderLeadDays] ?? "1 week";
      const onboardingFormPayload = {
        ...form,
        nudgesOn: form.notificationsEnabled,
        nudgeLead: legacyLeadLabel,
      };

      const res = await apiSaveOnboarding({
        householdId,
        userId,
        form: onboardingFormPayload,
      });
      if (!res.ok) throw new Error(res.error);

      router.replace("/(tabs)/BarcodeScanner");
    } catch (e: any) {
      Alert.alert("Couldn't save", e?.message || "Please try again.");
      setSaving(false);
    }
  };


  /* -------- helpers: clamp for feet/inches -------- */
  const clampNumber = (val: string, min: number, max: number, maxDigits: number) => {
    const digits = val.replace(/[^\d]/g, "").slice(0, maxDigits);
    if (!digits) return "";
    let n = parseInt(digits, 10);
    if (Number.isNaN(n)) return "";
    if (n < min) n = min;
    if (n > max) n = max;
    return String(n);
  };

  /* ---------------- Step bodies ---------------- */

  // STEP 1 — ESSENTIALS (Diet, Allergies)
  const Step1 = (
    <>
      <Section title="Step 1 — Essentials">
        <Text style={styles.purpose}>Tell us the basics so we immediately filter recipes.</Text>

        {/* Diet style */}
        <View>
          <Text style={styles.label}>Diet style (choose all that apply)</Text>
          <ChipRow
            options={DIET_STYLES}
            value={form.dietStyles}
            onChange={(v) => setForm((f) => ({ ...f, dietStyles: v as string[] }))}
            multiselect
          />
          <TextInput
            style={[styles.input]}
            placeholder="Other/Custom (optional)"
            value={form.dietOther}
            maxLength={35}
            onChangeText={(dietOther) =>
              setForm((f) => ({
                ...f,
                dietOther: dietOther.replace(/[^\S\r\n]/g, " ").slice(0, 35),
              }))
            }
            placeholderTextColor="#9CA3AF"
          />
        </View>

        {/* Allergies */}
        <View>
          <Text style={styles.label}>Allergies (medical) — check all that apply</Text>
          <ChipRow
            options={ALLERGIES}
            value={form.allergies}
            onChange={(v) => setForm((f) => ({ ...f, allergies: v as string[] }))}
            multiselect
          />
          <TextInput
            style={[styles.input]}
            placeholder="Other (optional)"
            value={form.allergyOther}
            maxLength={35}
            onChangeText={(allergyOther) =>
              setForm((f) => ({
                ...f,
                allergyOther: allergyOther.replace(/[^\S\r\n]/g, " ").slice(0, 35),
              }))
            }
            placeholderTextColor="#9CA3AF"
          />
        </View>
      </Section>
    </>
  );

  // STEP 2 — PREFERENCES (Skill, Avoid, Appliances, Notifications)
  const Step2 = (
    <>
      <Section title="Step 2 — Preferences">
        <Text style={styles.purpose}>
          Optional preferences help us match difficulty and what your kitchen supports.
        </Text>

        {/* Cooking skill */}
        <View>
          <Text style={styles.label}>Cooking skill level</Text>
          <ChipRow
            options={["Beginner", "Intermediate", "Advanced"]}
            value={form.skill}
            onChange={(v) => setForm((f) => ({ ...f, skill: v as Skill }))}
          />
        </View>

        {/* Ingredients to avoid */}
        <View>
          <Text style={styles.label}>Ingredients to avoid (personal preference)</Text>
          <TextInput
            style={[styles.input, { height: 64, textAlignVertical: "top" }]}
            multiline
            scrollEnabled={false}
            placeholder="e.g., cilantro, mushrooms, pork, shellfish, olives"
            value={form.avoidIngredients}
            maxLength={105}
            onChangeText={(avoidIngredients) =>
              setForm((f) => ({ ...f, avoidIngredients: avoidIngredients.slice(0, 105) }))
            }
            placeholderTextColor="#9CA3AF"
          />
        </View>

        {/* Appliances */}
        <View>
          <Text style={styles.label}>Household appliances (check all)</Text>
          <ChipRow
            options={APPLIANCES}
            value={form.appliances}
            onChange={(v) => setForm((f) => ({ ...f, appliances: v as string[] }))}
            multiselect
          />
          <TextInput
            style={[styles.input]}
            placeholder="Other (optional)"
            value={form.applianceOther}
            maxLength={25}
            onChangeText={(applianceOther) =>
              setForm((f) => ({ ...f, applianceOther: applianceOther.slice(0, 25) }))
            }
            placeholderTextColor="#9CA3AF"
          />
        </View>

        {/* Notifications */}
        <View style={{ gap: 12 }}>
          <View style={styles.rowBetween}>
            <Text style={styles.label}>Notifications</Text>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Text style={{ color: "#111827" }}>{form.notificationsEnabled ? "On" : "Off"}</Text>
              <Switch
                value={form.notificationsEnabled}
                onValueChange={(notificationsEnabled) =>
                  setForm((f) => ({
                    ...f,
                    notificationsEnabled,
                    nudgesOn: notificationsEnabled,
                  }))
                }
              />
            </View>
          </View>

          <Text style={styles.subtle}>Receive reminders when groceries are close to expiring.</Text>

          <View style={{ gap: 10, opacity: form.notificationsEnabled ? 1 : 0.5 }}>
            <Text style={styles.label}>When to notify</Text>
            <Text style={styles.subtle}>
              How soon before an item expires should we alert you?
            </Text>
            <ChipRow
              options={LEAD_DAY_OPTIONS.map((opt) => opt.label)}
              value={leadLabelFromValue(form.reminderLeadDays)}
              onChange={(label) => {
                if (!form.notificationsEnabled) return;
                const value = leadValueFromLabel(label);
                if (value == null) return;
                const displayLabel = leadLabelFromValue(value);
                setForm((f) => ({
                  ...f,
                  reminderLeadDays: value,
                  nudgeLead: LEGACY_VALUE_TO_LABEL[value] ?? displayLabel,
                }));
              }}
              disabled={!form.notificationsEnabled}
            />
          </View>

          <View style={{ gap: 10, opacity: form.notificationsEnabled ? 1 : 0.5 }}>
            <Text style={styles.label}>How often</Text>
            <Text style={styles.subtle}>
              If you choose 1 week, how often should reminders repeat?
            </Text>
            <ChipRow
              options={CADENCE_OPTIONS.map((opt) => opt.label)}
              value={CADENCE_OPTIONS.find((opt) => opt.value === form.reminderCadence)?.label}
              onChange={(label) => {
                if (!form.notificationsEnabled) return;
                const option = CADENCE_OPTIONS.find((opt) => opt.label === label);
                if (!option) return;
                setForm((f) => ({
                  ...f,
                  reminderCadence: option.value,
                }));
              }}
              disabled={!form.notificationsEnabled}
            />
          </View>
        </View>
      </Section>
    </>
  );

  // STEP 3 — HEALTH & GOALS (Optional + Units + Consent)
  const Step3 = (
    <>
      <Section title="Step 3 — Health & Goals (Optional)">
        <Text style={styles.subtle}>Used only to tailor macro/portion suggestions.</Text>

        {/* Measurement system */}
        <View>
          <Text style={styles.label}>Preferred measurement system</Text>
          <ChipRow
            options={["US (lbs, ft/in, °F)", "Metric (kg, cm, °C)"]}
            value={form.measurement === "Metric" ? "Metric (kg, cm, °C)" : "US (lbs, ft/in, °F)"}
            onChange={(v) => {
              const next: Measurement = (v as string).startsWith("Metric") ? "Metric" : "US";
              setForm((f) => ({
                ...f,
                measurement: next,
                ...(next === "Metric"
                  ? { heightFt: "", heightIn: "", weightLb: "" }
                  : { heightCm: "", weightKg: "" }),
              }));
            }}
          />
        </View>

        {/* Goal */}
        <View>
          <Text style={styles.label}>Primary goal</Text>
          <ChipRow
            options={["Lose weight", "Maintain", "Gain weight", "Performance", "None"]}
            value={form.goal}
            onChange={(v) => setForm((f) => ({ ...f, goal: v as Goal }))}
          />
        </View>

        {/* Activity */}
        <View>
          <Text style={styles.label}>Activity level</Text>
          <ChipRow
            options={["Sedentary", "Light", "Moderate", "Active", "Very active"]}
            value={form.activity}
            onChange={(v) => setForm((f) => ({ ...f, activity: v as Activity }))}
          />
        </View>

        {/* DOB + Age */}
        <View style={{ gap: 10 }}>
          <Text style={styles.label}>Date of birth (or age)</Text>
          <Pressable onPress={openDobPicker} style={styles.input}>
            <Text style={{ color: form.dob ? "#111827" : "#9CA3AF" }}>
              {form.dob ? form.dob : "Select date of birth (optional)"}
            </Text>
          </Pressable>

          <TextInput
            style={styles.input}
            placeholder="Age (optional)"
            keyboardType="number-pad"
            value={form.age}
            onChangeText={(age) =>
              setForm((f) => ({ ...f, age: age.replace(/[^\d]/g, "").slice(0, 3) }))
            }
            placeholderTextColor="#9CA3AF"
          />
        </View>

        {/* Height */}
        <View>
          <Text style={styles.label}>Height</Text>
          {form.measurement === "Metric" ? (
            <TextInput
              style={styles.input}
              placeholder="cm (optional)"
              keyboardType="number-pad"
              value={form.heightCm}
              onChangeText={(heightCm) =>
                setForm((f) => ({ ...f, heightCm: heightCm.replace(/[^\d]/g, "").slice(0, 3) }))
              }
              placeholderTextColor="#9CA3AF"
            />
          ) : (
            <View style={{ flexDirection: "row", gap: 10 }}>
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="ft"
                keyboardType="number-pad"
                value={form.heightFt}
                onChangeText={(heightFt) =>
                  setForm((f) => ({ ...f, heightFt: clampNumber(heightFt, 0, 9, 1) }))
                }
                placeholderTextColor="#9CA3AF"
              />
              <TextInput
                style={[styles.input, { flex: 1 }]}
                placeholder="in"
                keyboardType="number-pad"
                value={form.heightIn}
                onChangeText={(heightIn) =>
                  setForm((f) => ({ ...f, heightIn: clampNumber(heightIn, 0, 11, 2) }))
                }
                placeholderTextColor="#9CA3AF"
              />
            </View>
          )}
        </View>

        {/* Weight */}
        <View>
          <Text style={styles.label}>Weight</Text>
          {form.measurement === "Metric" ? (
            <TextInput
              style={styles.input}
              placeholder="kg"
              keyboardType="number-pad"
              value={form.weightKg}
              onChangeText={(weightKg) =>
                setForm((f) => ({ ...f, weightKg: weightKg.replace(/[^\d]/g, "").slice(0, 3) }))
              }
              placeholderTextColor="#9CA3AF"
            />
          ) : (
            <TextInput
              style={styles.input}
              placeholder="lb"
              keyboardType="number-pad"
              value={form.weightLb}
              onChangeText={(weightLb) =>
                setForm((f) => ({ ...f, weightLb: weightLb.replace(/[^\d]/g, "").slice(0, 3) }))
              }
              placeholderTextColor="#9CA3AF"
            />
          )}
        </View>
      </Section>

      <Section title="Privacy & Consent">
        <Text style={styles.label}>
          Allow us to use everything in this form—preferences, allergies, goals—to tailor nutrition
          guidance and improve our AI and company demographics.
        </Text>
        <ChipRow
          options={["Yes", "No"]}
          value={form.consent}
          onChange={(v) => setForm((f) => ({ ...f, consent: v as "Yes" | "No" }))}
        />
      </Section>
    </>
  );

  return (
    // ⛑️ Reserve only the top safe-area here; bottom is handled manually
    <SafeAreaView style={styles.safe} edges={["top"]}>
      {/* Measure header height so the KAV offset is exact */}
      <View style={styles.header} onLayout={(e) => setHeaderH(e.nativeEvent.layout.height)}>
        <PillProgress step={step} />
      </View>

      {/* Keyboard avoidance wrapper */}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : "height"}
        keyboardVerticalOffset={headerH}
      >
        <ScrollView
          contentContainerStyle={[
            styles.body,
            { paddingBottom: kbVisible ? 12 : 24 + insets.bottom }, // tighten when keyboard shows
          ]}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
        >
          {step === 1 && Step1}
          {step === 2 && Step2}
          {step === 3 && Step3}
        </ScrollView>

        {/* Footer: add bottom safe-area only when keyboard is hidden */}
        <View
          style={[
            styles.footer,
            { paddingBottom: kbVisible ? 8 : 8 + insets.bottom },
          ]}
        >
          {/* Left: Back only on steps > 1 */}
          <View>
            {step > 1 ? (
              <Pressable onPress={prev}>
                <Text style={styles.link}>Back</Text>
              </Pressable>
            ) : (
              <View />
            )}
          </View>

          <View style={{ flexDirection: "row", gap: 10 }}>
            {step < 3 && (
              <Pressable style={styles.secondaryBtn} onPress={next}>
                <Text style={styles.secondaryBtnText}>Skip this section</Text>
              </Pressable>
            )}

            {step < 3 ? (
              <Pressable style={styles.primaryBtn} onPress={next}>
                <Text style={styles.primaryBtnText}>Next</Text>
              </Pressable>
            ) : (
              <Pressable style={styles.primaryBtn} onPress={finish} disabled={saving}>
                {saving ? (
                  <ActivityIndicator color="#fff" />
                ) : (
                  <Text style={styles.primaryBtnText}>Finish</Text>
                )}
              </Pressable>
            )}
          </View>
        </View>
      </KeyboardAvoidingView>

      {/* iOS DOB picker modal */}
      <Modal transparent visible={iosDobPicker.visible} animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={{ fontWeight: "700", marginBottom: 8 }}>Pick a date</Text>
            <View style={{ marginTop: 8 }}>
              <DateTimePicker
                mode="date"
                display={Platform.OS === "ios" ? "inline" : "default"}
                value={iosDobPicker.date}
                themeVariant="light"
                style={{ alignSelf: "stretch", height: 330 }}
                onChange={(_: DateTimePickerEvent, d?: Date) => {
                  if (d) setIosDobPicker((s) => ({ ...s, date: d }));
                }}
              />
            </View>

            <View style={{ height: 8 }} />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 12 }}>
              <Pressable
                onPress={() => setIosDobPicker((s) => ({ ...s, visible: false }))}
                style={styles.modalBtn}
              >
                <Text>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  setForm((f) => ({ ...f, dob: formatDate(iosDobPicker.date) }));
                  setIosDobPicker((s) => ({ ...s, visible: false }));
                }}
                style={[styles.modalBtn, styles.modalBtnPrimary]}
              >
                <Text style={{ color: "white", fontWeight: "700" }}>Set</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

/* ---------------- Styles ---------------- */

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: "#E5E7EB" },

  header: {
    paddingHorizontal: 16,
    paddingTop: 8,
    paddingBottom: 4,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  progressRow: { flexDirection: "row", gap: 8, alignItems: "center", flex: 1 },
  pillSegment: {
    flex: 1,
    height: 36,
    borderRadius: 999,
    alignItems: "center",
    justifyContent: "center",
  },
  pillActive: { backgroundColor: "#10B981" },
  pillInactive: { backgroundColor: "#D1D5DB" },
  pillText: { fontWeight: "800", fontSize: 14 },
  pillTextActive: { color: "#FFFFFF" },
  pillTextInactive: { color: "#374151" },

  body: { padding: 16, paddingBottom: 28 },

  sectionTitle: { fontSize: 18, fontWeight: "800", color: "#111827", marginBottom: 6 },
  label: { fontSize: 14, color: "#111827", fontWeight: "600", marginBottom: 8 },
  subtle: { color: "#4B5563", marginBottom: 8 },
  purpose: { color: "#4B5563" },

  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 12 },
  chip: {
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: "#FFFFFF",
    borderRadius: 999,
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  chipSelected: {
    backgroundColor: "#111827",
    borderColor: "#111827",
  },
  chipDisabled: { opacity: 0.5 },
  chipText: { color: "#111827", fontWeight: "600" },
  chipTextSelected: { color: "#FFFFFF" },
  chipTextDisabled: { color: "#9CA3AF" },

  input: {
    backgroundColor: "#FFFFFF",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    elevation: 2,
    fontSize: 16,
    color: "#111827",
  },

  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },

  footer: {
    padding: 16,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#D1D5DB",
    backgroundColor: "#E5E7EB",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },

  primaryBtn: {
    backgroundColor: "#000",
    paddingVertical: 14,
    paddingHorizontal: 18,
    borderRadius: 28,
    alignItems: "center",
  },
  primaryBtnText: { color: "#fff", fontWeight: "700", fontSize: 16 },

  secondaryBtn: {
    backgroundColor: "#FFFFFF",
    paddingVertical: 14,
    paddingHorizontal: 16,
    borderRadius: 28,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    alignItems: "center",
    minWidth: 140,
  },
  secondaryBtnText: { color: "#111827", fontWeight: "700" },

  link: { color: "#2563EB", fontWeight: "700" },

  /* Modal */
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.35)",
    justifyContent: "center",
    alignItems: "center",
  },
  modalCard: {
    width: "92%",
    backgroundColor: "#fff",
    borderRadius: 24,
    padding: 16,
  },
  modalBtn: {
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: "#eee",
  },
  modalBtnPrimary: {
    backgroundColor: "#2b73ff",
  },
});
