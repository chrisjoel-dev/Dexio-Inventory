// app/(tabs)/Inventory.tsx
import { DEFAULT_CATEGORIES, NutritionFacts } from "@/app/(tabs)/BarcodeScanner";
import {
  API_BASE,
  apiGetMyHousehold,
  apiDeleteInventoryItems,
  apiFetchHouseholdSettings,
  apiFetchUserPreferences,
  apiManualAddInventory,
  apiMoveInventoryItems,
  apiUpdateHouseholdCategories,
  apiUpdateInventoryItem,
  apiUploadImage,
  type ApiHouseholdSummary,
} from "@/services/api";
import { getSession, updateSession } from "@/services/session";
import { FontAwesome } from "@expo/vector-icons";
import DateTimePicker, { DateTimePickerAndroid, DateTimePickerEvent } from "@react-native-community/datetimepicker";
import * as ImagePicker from "expo-image-picker";
import { LinearGradient } from "expo-linear-gradient";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  TouchableWithoutFeedback,
  View
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import {
  CADENCE_OPTIONS,
  LEAD_DAY_OPTIONS,
  NO_REMINDER_OPTION,
  labelForCadence as getCadenceLabel,
  labelForLeadDays as getLeadDaysLabel,
  type ReminderCadence,
} from "@/lib/reminderOptions";

type PermissionKey = "canScan" | "canEdit" | "canAddManual";

const FULL_PERMISSION_TEMPLATE = Object.freeze({
  canScan: true,
  canEdit: true,
  canAddManual: true,
});

const fullPermissions = () => ({ ...FULL_PERMISSION_TEMPLATE });

/* ---------------- picker compat ---------------- */
const pickerMediaProp = () => {
  const anyPicker = ImagePicker as any;
  if (anyPicker?.MediaType) {
    return { mediaTypes: [anyPicker.MediaType.Images] as any };
  }
  return { mediaTypes: anyPicker.MediaTypeOptions.Images as any };
};

/* ---------------- types ---------------- */

type NutriValues = {
  calories_kcal?: number;
  fat_g?: number;
  satfat_g?: number;
  transfat_g?: number;
  cholesterol_mg?: number;
  sodium_mg?: number;
  carbs_g?: number;
  fiber_g?: number;
  sugars_g?: number;
  added_sugars_g?: number;
  protein_g?: number;
};

const NUTRITION_KEYS: (keyof NutriValues)[] = [
  "calories_kcal",
  "fat_g",
  "satfat_g",
  "transfat_g",
  "cholesterol_mg",
  "sodium_mg",
  "carbs_g",
  "fiber_g",
  "sugars_g",
  "added_sugars_g",
  "protein_g",
];

function toNutriValues(
  source?: Partial<Record<keyof NutriValues, number | null | undefined>>
): NutriValues {
  const next: NutriValues = {};
  if (!source) return next;
  for (const key of NUTRITION_KEYS) {
    const value = source[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      next[key] = value;
    }
  }
  return next;
}

function nutriValuesToRecord(n: NutriValues): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of NUTRITION_KEYS) {
    const value = n[key];
    if (typeof value === "number" && Number.isFinite(value)) {
      out[key] = value;
    }
  }
  return out;
}

type InventoryItem = {
  _id: string;
  quantity: number;
  category?: string | null;
  expiryDates?: (string | null)[];
  reminderLeadDays?: number | null;
  reminderCadence?: ReminderCadence;
  addedVia?: "scanner" | "manual";
  productId?: {
    name?: string;
    brand?: string | null;
    image?: string | null;
    servingSizeText?: string | null;
    hasServingData?: boolean;
    servingsCount?: number | null;
    per100g?: NutriValues;
    perServing?: NutriValues;
    source?: "OFF" | "USDA" | "manual";
  } | null;
};

type ISODate = string;

type FormRow = {
  name: string;
  brand: string;
  image: string | null;
  count: number;
  sameExpiryForAll: boolean;
  expiryDates: (ISODate | null)[];
  category?: string | null;
  reminderLeadDays?: number | null;
  reminderCadence?: ReminderCadence;
  servingSizeText?: string | null;
  perServing?: NutriValues;
};

const emptyFormRow: FormRow = {
  name: "",
  brand: "",
  image: null,
  count: 1,
  sameExpiryForAll: true,
  expiryDates: [null],
  category: null,
  reminderLeadDays: null,
  reminderCadence: "once",
  servingSizeText: null,
  perServing: {},
};

/* ---------------- reminder config ---------------- */

type ReminderLeadChoice = { label: string; value: number | null };
type ReminderCadenceChoice = { label: string; value: ReminderCadence };

const REMIND_LEADS: ReminderLeadChoice[] = [
  ...LEAD_DAY_OPTIONS.map((option) => ({ label: option.label, value: option.value })),
  NO_REMINDER_OPTION,
];
const REMIND_CADENCE: ReminderCadenceChoice[] = CADENCE_OPTIONS;
const labelForLead = (days: number | null | undefined) => getLeadDaysLabel(days);
const labelForCadence = (c?: ReminderCadence) => getCadenceLabel(c);

/* ---------------- helpers ---------------- */

function ensureArrayLen(arr: (ISODate | null)[], len: number, fillWith: ISODate | null = null) {
  const out = arr.slice(0, len);
  while (out.length < len) out.push(fillWith);
  return out;
}
function fmtISODate(d: Date): ISODate {
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, "0");
  const day = `${d.getDate()}`.padStart(2, "0");
  return `${y}-${m}-${day}`;
}
function parseISODate(s: ISODate): Date {
  const [y, m, d] = s.split("-").map((x) => parseInt(x, 10));
  return new Date(y, (m || 1) - 1, d || 1);
}
function fmtReadable(iso?: string | null) {
  if (!iso) return "Select date";
  const d = parseISODate(iso);
  if (isNaN(d.getTime())) return "Select date";
  return d.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}
const hasNutritionValues = (values?: NutriValues | null) =>
  !!values && Object.values(values).some((v) => typeof v === "number" && Number.isFinite(v));

const MAX_CATEGORY_LEN = 25;
const MAX_PRODUCT_FIELD_LEN = 25;
const ALL_CATEGORY_LABEL = "All";
const UNCATEGORIZED_LABEL = "Uncategorized";
const sanitizeCategoryLabel = (raw: string) => raw.trim().slice(0, MAX_CATEGORY_LEN);
const isAllLabel = (value?: string | null) => (value ?? "").trim().toLowerCase() === ALL_CATEGORY_LABEL.toLowerCase();
const isUncategorizedLabel = (value?: string | null) =>
  (value ?? "").trim().toLowerCase() === UNCATEGORIZED_LABEL.toLowerCase();

function dedupeCategories(list: string[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    const clean = sanitizeCategoryLabel(String(entry || ""));
    if (!clean || isAllLabel(clean)) continue;
    const key = clean.toLowerCase();
    if (!seen.has(key)) {
      out.push(clean);
      seen.add(key);
    }
  }
  return out;
}
function ensureProtectedCategories(list: string[]) {
  const deduped = dedupeCategories(list);
  const withoutUncat = deduped.filter((c) => !isUncategorizedLabel(c));
  return [UNCATEGORIZED_LABEL, ...withoutUncat];
}
function sortCategoriesAlpha(list: string[]) {
  const normalized = ensureProtectedCategories(list);
  if (normalized.length <= 1) return normalized;
  const [first, ...rest] = normalized;
  return [first, ...rest.slice().sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }))];
}
const displayCategory = (value?: string | null) => {
  const trimmed = (value ?? "").trim();
  return trimmed ? trimmed : UNCATEGORIZED_LABEL;
};

/* ---------------- DV (for %DV calc in editor) ---------------- */
const DV = {
  fat_g: 78,
  satfat_g: 20,
  cholesterol_mg: 300,
  sodium_mg: 2300,
  carbs_g: 275,
  fiber_g: 28,
  added_sugars_g: 50,
  protein_g: 50,
};

/* ---------------- main component ---------------- */

export default function Inventory() {
  const insets = useSafeAreaInsets();

  const initialSortApplied = useRef(false);
  const [sessionInfo, setSessionInfo] = useState<{ householdId: string; userId: string; email?: string | null } | null>(null);
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [categories, setCategories] = useState(() => sortCategoriesAlpha(DEFAULT_CATEGORIES));
  const [activeCategory, setActiveCategory] = useState<string>(ALL_CATEGORY_LABEL);
  const [searchQuery, setSearchQuery] = useState("");
  const [newCategoryDraft, setNewCategoryDraft] = useState("");
  const [showDynamicCategories, setShowDynamicCategories] = useState(true);

  const [categoryMenu, setCategoryMenu] = useState<{ visible: boolean; target: string | null }>({
    visible: false,
    target: null,
  });
  const [renameDialog, setRenameDialog] = useState<{ target: string; value: string } | null>(null);
  const [deleteDialog, setDeleteDialog] = useState<{ target: string; destination: string } | null>(null);
  const [categoryBusy, setCategoryBusy] = useState(false);

  // Unified sheet controller
  const [sheet, setSheet] = useState<{
    visible: boolean;
    mode: "manual" | "view" | "edit";
    item: InventoryItem | null;
  }>({ visible: false, mode: "manual", item: null });

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [moveModalVisible, setMoveModalVisible] = useState(false);
  const [memberPermissions, setMemberPermissions] = useState<{ canScan: boolean; canEdit: boolean; canAddManual: boolean } | null>(null);
  const memberPermissionsRef = useRef<typeof memberPermissions>(null);
  const sessionInfoRef = useRef<typeof sessionInfo>(null);
  const [prefDefaults, setPrefDefaults] = useState<{ leadDays: number; cadence: ReminderCadence }>({
    leadDays: 3,
    cadence: "once",
  });

  const refreshReminderDefaults = useCallback(async () => {
    try {
      const prefs = await apiFetchUserPreferences();
      const defaults = prefs?.reminderDefaults;
      if (defaults && typeof defaults.leadDays === "number" && defaults.cadence) {
        setPrefDefaults((prev) => {
          if (prev.leadDays === defaults.leadDays && prev.cadence === defaults.cadence) {
            return prev;
          }
          return {
            leadDays: defaults.leadDays,
            cadence: defaults.cadence as ReminderCadence,
          };
        });
      }
    } catch (err) {
      console.warn("inventory: failed to refresh reminder defaults", err);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      (async () => {
        try {
          const sess = await getSession();
          if (!active) return;
          setSessionInfo({
            householdId: sess.householdId,
            userId: sess.userId,
            email: sess.email ? sess.email.toLowerCase() : null,
          });
          if (sess.householdId) {
            void fetchInventory({ overrideHouseholdId: sess.householdId });
          } else {
            setItems([]);
            setLoading(false);
          }
          const defaults = sess.preferences?.reminderDefaults;
          if (defaults && typeof defaults.leadDays === "number" && defaults.cadence) {
            setPrefDefaults((prev) => {
              if (prev.leadDays === defaults.leadDays && prev.cadence === defaults.cadence) {
                return prev;
              }
              return {
                leadDays: defaults.leadDays,
                cadence: defaults.cadence as ReminderCadence,
              };
            });
          }
          void refreshReminderDefaults();
        } catch {
          if (active) {
            setSessionInfo(null);
            setLoading(false);
          }
        }
      })();
      return () => {
        active = false;
      };
    }, [refreshReminderDefaults])
  );

  const applyCategories = useCallback(
    (list: string[], options: { sort?: boolean } = {}) => {
      const normalized = ensureProtectedCategories(list);
      const shouldSort = !!options.sort && !initialSortApplied.current;
      const next = shouldSort ? sortCategoriesAlpha(normalized) : normalized;
      if (shouldSort) initialSortApplied.current = true;
      setCategories(next);
    },
    []
  );

  const derivePermissions = useCallback(
    (summary: ApiHouseholdSummary | null) => {
      if (!summary) return null;
      const membersList = Array.isArray(summary.members) ? summary.members : [];
      const sessionId = sessionInfo?.userId;
      const sessionEmail = sessionInfo?.email;
      const match = membersList.find((member) => {
        const memberEmail = member.email ? member.email.toLowerCase() : null;
        if (sessionId && (member.appUserId === sessionId || member.userMongoId === sessionId)) {
          return true;
        }
        if (sessionEmail && memberEmail && memberEmail === sessionEmail) {
          return true;
        }
        return false;
      });
      return match?.permissions ?? null;
    },
    [sessionInfo?.userId, sessionInfo?.email]
  );

  const ensureLatestPermissions = useCallback(async () => {
    try {
      const res = await apiGetMyHousehold();
      if (!res.ok) throw new Error(res.error);
      const summary = res.data;
      const nextHouseholdId = summary.household?.householdId ?? null;
      const prevInfo = sessionInfoRef.current;
      const prevHouseholdId = prevInfo?.householdId ?? null;
      if (nextHouseholdId && nextHouseholdId !== prevHouseholdId) {
        await updateSession({ householdId: nextHouseholdId });
        const refreshed = await getSession().catch(() => null);
        if (refreshed) {
          setSessionInfo({
            householdId: refreshed.householdId,
            userId: refreshed.userId,
            email: refreshed.email ? refreshed.email.toLowerCase() : null,
          });
        } else if (prevInfo) {
          setSessionInfo({ ...prevInfo, householdId: nextHouseholdId });
        } else {
          setSessionInfo({ householdId: nextHouseholdId, userId: "", email: null });
        }
        setItems([]);
      } else if (!nextHouseholdId && prevHouseholdId) {
        await updateSession({ householdId: "" });
        if (prevInfo) {
          setSessionInfo({ ...prevInfo, householdId: "" });
        } else {
          setSessionInfo(null);
        }
        setItems([]);
      }
      const members = Array.isArray(summary.members) ? summary.members : [];
      let perms = derivePermissions(summary);
      if (!perms) {
        const sessionId = sessionInfo?.userId ?? null;
        const sessionEmail = sessionInfo?.email ?? null;
        const fallbackMatch = members.find((member) => {
          const memberEmail = member.email ? member.email.toLowerCase() : null;
          const matchesId =
            !!sessionId &&
            (member.appUserId === sessionId || member.userMongoId === sessionId);
          const matchesEmail = !!sessionEmail && memberEmail === sessionEmail;
          const isLikelyCreator =
            member.isCreator &&
            (!sessionId ||
              member.userMongoId === sessionId ||
              member.appUserId === sessionId ||
              (!!memberEmail && !!sessionEmail && memberEmail === sessionEmail));
          const soleMember = members.length === 1 && member.isCreator;
          return matchesId || matchesEmail || isLikelyCreator || soleMember;
        });
        if (fallbackMatch?.permissions) {
          perms = fallbackMatch.permissions;
        } else if (members.length === 0) {
          perms = fullPermissions();
        } else {
          perms = memberPermissionsRef.current ?? fullPermissions();
        }
      }
      const resolved = perms ?? fullPermissions();
      setMemberPermissions(resolved);
      return resolved;
    } catch (err) {
      console.warn("inventory: failed to refresh permissions", err);
      const fallback = memberPermissionsRef.current ?? fullPermissions();
      setMemberPermissions(fallback);
      return fallback;
    }
  }, [derivePermissions, sessionInfo?.userId, sessionInfo?.email]);

  useEffect(() => {
    memberPermissionsRef.current = memberPermissions;
  }, [memberPermissions]);

  useEffect(() => {
    sessionInfoRef.current = sessionInfo;
  }, [sessionInfo]);

  useEffect(() => {
    if (!sessionInfo?.householdId) return;
    setMemberPermissions(null);
    void ensureLatestPermissions();
  }, [sessionInfo?.householdId, ensureLatestPermissions]);

  /* ----------- effects ----------- */

  useEffect(() => {
    if (!sessionInfo?.householdId) return;
    fetchInventory({ overrideHouseholdId: sessionInfo.householdId, silent: true });
    (async () => {
      try {
        const res = await apiFetchHouseholdSettings(sessionInfo.householdId);
        if (res.ok && res.data.categories?.length) {
          applyCategories(res.data.categories, { sort: true });
        }
      } catch {
        /* keep defaults */
      }
    })();
  }, [applyCategories, sessionInfo?.householdId]);

  useEffect(() => {
    setItems([]);
  }, [sessionInfo?.householdId]);

  useEffect(() => {
    setCategories(sortCategoriesAlpha(DEFAULT_CATEGORIES));
    setActiveCategory(ALL_CATEGORY_LABEL);
    setSearchQuery("");
  }, [sessionInfo?.householdId]);

  useEffect(() => {
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(items.map((it) => it._id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (valid.has(id)) {
          next.add(id);
        } else {
          changed = true;
        }
      });
      return changed ? next : prev;
    });
  }, [items]);

  async function fetchInventory(options: { silent?: boolean; overrideHouseholdId?: string } = {}) {
    const { silent = false, overrideHouseholdId } = options;
    if (!silent) setLoading(true);
    try {
      const householdId =
        overrideHouseholdId ||
        (await getSession().catch(() => ({ householdId: "" } as any))).householdId;
      if (!householdId) {
        setItems([]);
        return;
      }
      const res = await fetch(`${API_BASE}/inventory/list?householdId=${householdId}&t=${Date.now()}`);
      const json = await res.json();
      if (json.ok) {
        const incoming: InventoryItem[] = Array.isArray(json.items) ? (json.items as InventoryItem[]) : [];
        const normalized = incoming.map((item): InventoryItem => {
          if (item.addedVia) return item;
          const inferred: InventoryItem["addedVia"] =
            item.productId?.source === "manual" ? "manual" : undefined;
          return inferred ? { ...item, addedVia: inferred } : item;
        });
        setItems(normalized);
      }
    } finally {
      setLoading(false);
    }
  }

  /* ---------------- derived ---------------- */
  const visibleItems = useMemo(() => {
    const searchLower = searchQuery.toLowerCase();
    return items.filter((item) => {
      const itemCategory = displayCategory(item.category);
      const matchCategory = activeCategory === ALL_CATEGORY_LABEL || itemCategory === activeCategory;
      const nameSafe = item.productId?.name || "";
      const matchSearch = nameSafe.toLowerCase().includes(searchLower);
      return matchCategory && matchSearch;
    });
  }, [items, activeCategory, searchQuery]);

  const filteredCategories = useMemo(() => categories, [categories]);
  const canManualAdd = memberPermissions?.canAddManual ?? true;
  const canEditItems = memberPermissions?.canEdit ?? true;
  const showPermissionNote =
    !!memberPermissions && (!memberPermissions.canAddManual || !memberPermissions.canEdit);

  const handleManualAddPress = useCallback(() => {
    void (async () => {
      const perms = await ensureLatestPermissions();
      if (perms && !perms.canAddManual) {
        Alert.alert("Permission required", "You do not have permission to add items manually.");
        return;
      }
      setSheet({ visible: true, mode: "manual", item: null });
    })();
  }, [ensureLatestPermissions]);

  const openItemDetails = useCallback(
    (target: InventoryItem) => {
      void (async () => {
        await ensureLatestPermissions();
        setSheet({ visible: true, mode: "view", item: target });
      })();
    },
    [ensureLatestPermissions]
  );

  const handleRequestMode = useCallback(
    (mode: "manual" | "view" | "edit") => {
      if (mode === "edit") {
        void (async () => {
          const perms = await ensureLatestPermissions();
          if (perms && !perms.canEdit) {
            Alert.alert("Permission required", "Ask your household creator for access.");
            return;
          }
          setSheet((s) => ({ ...s, mode }));
        })();
        return;
      }
      setSheet((s) => ({ ...s, mode }));
    },
    [ensureLatestPermissions]
  );

  const ensurePermissionFor = useCallback(
    async (perm: PermissionKey) => {
      const perms = await ensureLatestPermissions();
      return perms ? !!perms[perm] : false;
    },
    [ensureLatestPermissions]
  );

  const categoryStats = useMemo(() => {
    const counts = new Map<string, number>();
    let total = 0;
    for (const item of items) {
      const qty = Number(item.quantity) || 0;
      if (!Number.isFinite(qty)) continue;
      total += qty;
      const label = displayCategory(item.category);
      counts.set(label, (counts.get(label) ?? 0) + qty);
    }
    return { counts, total };
  }, [items]);

  const extraCategories = useMemo(() => {
    const seen = new Set(categories.map((c) => c.toLowerCase()));
    const extras: string[] = [];
    for (const item of items) {
      const label = displayCategory(item.category);
      const lower = label.toLowerCase();
      if (!seen.has(lower) && !extras.some((name) => name.toLowerCase() === lower)) {
        extras.push(label);
      }
    }
    return extras;
  }, [items, categories]);

  const dynamicCategories = useMemo(() => {
    const base = categories.filter((name) => !isUncategorizedLabel(name));
    const seen = new Set(base.map((name) => name.toLowerCase()));
    const extras = extraCategories
      .filter((name) => {
        const lower = name.toLowerCase();
        if (seen.has(lower)) return false;
        seen.add(lower);
        return true;
      })
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: "base" }));
    return [...base, ...extras];
  }, [categories, extraCategories]);
  const categoryLowerSet = useMemo(() => new Set(categories.map((name) => name.toLowerCase())), [categories]);
  const dynamicCategoryRows = useMemo(() => {
    if (dynamicCategories.length === 0) return [];
    const rowCount = Math.min(3, dynamicCategories.length);
    const rows: string[][] = [];
    let index = 0;
    let remaining = dynamicCategories.length;
    let slots = rowCount;
    while (slots > 0) {
      const itemsPerRow = Math.ceil(remaining / slots);
      const slice = dynamicCategories.slice(index, index + itemsPerRow);
      rows.push(slice);
      index += itemsPerRow;
      remaining -= itemsPerRow;
      slots -= 1;
    }
    return rows;
  }, [dynamicCategories]);

  const deleteOptions = useMemo(() => {
    if (!deleteDialog) return [];
    const targetLower = deleteDialog.target.toLowerCase();
    const results: string[] = [];
    const addOption = (name: string) => {
      const lower = name.toLowerCase();
      if (lower === targetLower || isUncategorizedLabel(name)) return;
      if (!results.some((existing) => existing.toLowerCase() === lower)) {
        results.push(name);
      }
    };
    categories.forEach(addOption);
    extraCategories.forEach(addOption);
    return results;
  }, [deleteDialog, categories, extraCategories]);

  const totalItemCount = categoryStats.total;
  const categoryCounts = categoryStats.counts;

  useEffect(() => {
    const valid = new Set<string>([ALL_CATEGORY_LABEL, UNCATEGORIZED_LABEL, ...dynamicCategories]);
    if (!valid.has(activeCategory)) {
      setActiveCategory(ALL_CATEGORY_LABEL);
    }
  }, [activeCategory, dynamicCategories]);

  const selectionCount = selectedIds.size;
  const hasSelection = selectionCount > 0;
  const listPadBottom = Math.max(120, insets.bottom + (hasSelection ? 200 : 120));

  /* ---------------- category CRUD helpers ---------------- */

  const persistCategories = useCallback(
    async (nextRaw: string[], prevRaw: string[], options: { sort?: boolean } = {}) => {
      const { sort = false } = options;
      const nextNormalized = ensureProtectedCategories(nextRaw);
      const prevNormalized = ensureProtectedCategories(prevRaw);
      applyCategories(nextNormalized, { sort });
      try {
        const { householdId } = await getSession();
        const res = await apiUpdateHouseholdCategories(householdId, nextNormalized);
        if (!res.ok) throw new Error(res.error);
        if (Array.isArray(res.data.categories) && res.data.categories.length > 0) {
          const serverNormalized = ensureProtectedCategories(res.data.categories);
          const canonicalMap = new Map(serverNormalized.map((name) => [name.toLowerCase(), name]));
          const merged: string[] = [];
          const seen = new Set<string>();
          for (const name of nextNormalized) {
            const canonical = canonicalMap.get(name.toLowerCase()) ?? name;
            if (!seen.has(canonical.toLowerCase())) {
              merged.push(canonical);
              seen.add(canonical.toLowerCase());
            }
          }
          for (const name of serverNormalized) {
            const lower = name.toLowerCase();
            if (!seen.has(lower)) {
              merged.push(name);
              seen.add(lower);
            }
          }
          applyCategories(merged, { sort });
        } else {
          applyCategories(nextNormalized, { sort });
        }
      } catch (err: any) {
        console.error("persistCategories error:", err?.message);
        applyCategories(prevNormalized, { sort: false });
        Alert.alert("Couldn't update categories", err?.message || "Please try again.");
        throw err;
      }
    },
    [applyCategories]
  );

  const createCategory = useCallback(
    async (raw: string, opts: { select?: boolean } = {}) => {
      const sanitized = sanitizeCategoryLabel(raw);
      const shouldSelect = !!opts.select;
      if (!sanitized || isAllLabel(sanitized)) return null;
      if (isUncategorizedLabel(sanitized)) {
        if (shouldSelect) setActiveCategory(UNCATEGORIZED_LABEL);
        return UNCATEGORIZED_LABEL;
      }
      const prev = categories;
      const targetLower = sanitized.toLowerCase();
      const existing = prev.find((c) => c.toLowerCase() === targetLower);
      if (existing) {
        if (shouldSelect) setActiveCategory(existing);
        return existing;
      }
      try {
        setCategoryBusy(true);
        const baseWithoutTarget = prev.filter(
          (c) => !isUncategorizedLabel(c) && c.toLowerCase() !== targetLower
        );
        const nextList = [UNCATEGORIZED_LABEL, sanitized, ...baseWithoutTarget];
        await persistCategories(nextList, prev, { sort: false });
        if (shouldSelect) setActiveCategory(sanitized);
        return sanitized;
      } catch {
        return null;
      } finally {
        setCategoryBusy(false);
      }
    },
    [categories, persistCategories]
  );

  const openCategoryMenu = useCallback(
    (name: string) => {
      if (categoryBusy) return;
      const label = displayCategory(name);
      if (isUncategorizedLabel(label) || isAllLabel(label)) return;
      const exists = categories.some((c) => c.toLowerCase() === label.toLowerCase());
      if (!exists) return;
      setCategoryMenu({ visible: true, target: label });
    },
    [categoryBusy, categories]
  );

  const closeCategoryMenu = useCallback(() => setCategoryMenu({ visible: false, target: null }), []);

  const startRenameCategory = useCallback(
    (name: string) => {
      closeCategoryMenu();
      setRenameDialog({ target: name, value: name });
    },
    [closeCategoryMenu]
  );

  const startDeleteCategory = useCallback(
    (name: string) => {
      closeCategoryMenu();
      setDeleteDialog({ target: name, destination: UNCATEGORIZED_LABEL });
    },
    [closeCategoryMenu]
  );

  const submitRenameCategory = useCallback(async () => {
    if (!renameDialog) return;
    const target = renameDialog.target;
    const trimmed = sanitizeCategoryLabel(renameDialog.value);
    if (!trimmed) {
      Alert.alert("Invalid name", "Category name cannot be empty.");
      return;
    }
    if (isAllLabel(trimmed) || isUncategorizedLabel(trimmed)) {
      Alert.alert("Invalid name", "This name is reserved. Please choose another.");
      return;
    }
    const prevList = categories;
    const targetLower = target.toLowerCase();
    if (!prevList.some((c) => c.toLowerCase() === targetLower)) {
      setRenameDialog(null);
      return;
    }
    const trimmedLower = trimmed.toLowerCase();
    const duplicate = prevList.find((c) => c.toLowerCase() === trimmedLower && c.toLowerCase() !== targetLower);
    if (duplicate) {
      Alert.alert("Category exists", "You already have a category with that name.");
      return;
    }
    const nextList = prevList.map((c) => (c.toLowerCase() === targetLower ? trimmed : c));
    try {
      setCategoryBusy(true);
      await persistCategories(nextList, prevList);

      const idsToMove = items
        .filter((item) => displayCategory(item.category).toLowerCase() === targetLower)
        .map((item) => item._id);

      if (idsToMove.length) {
        const { householdId } = await getSession();
        const res = await apiMoveInventoryItems(householdId, idsToMove, trimmed);
        if (!res.ok) throw new Error(res.error);
      }

      setItems((prevItems) =>
        prevItems.map((item) =>
          displayCategory(item.category).toLowerCase() === targetLower ? { ...item, category: trimmed } : item
        )
      );
      if (activeCategory.toLowerCase() === targetLower) setActiveCategory(trimmed);
      setRenameDialog(null);
    } catch (err: any) {
      if (err?.message && !String(err.message).includes("Couldn't update categories")) {
        Alert.alert("Couldn't rename category", err.message || "Please try again.");
      }
    } finally {
      setCategoryBusy(false);
    }
  }, [renameDialog, categories, items, persistCategories, activeCategory]);

  const submitDeleteCategory = useCallback(async () => {
    if (!deleteDialog) return;
    const { target, destination } = deleteDialog;
    if (isUncategorizedLabel(target)) {
      setDeleteDialog(null);
      return;
    }
    const prevList = categories;
    const targetLower = target.toLowerCase();
    if (!prevList.some((c) => c.toLowerCase() === targetLower)) {
      setDeleteDialog(null);
      return;
    }
    const nextList = prevList.filter((c) => c.toLowerCase() !== targetLower);
    const destLabel = displayCategory(destination);
    const moveToUncategorized = isUncategorizedLabel(destLabel);
    const destForApi = moveToUncategorized ? null : sanitizeCategoryLabel(destLabel);
    try {
      setCategoryBusy(true);
      await persistCategories(nextList, prevList);

      const idsToMove = items
        .filter((item) => displayCategory(item.category).toLowerCase() === targetLower)
        .map((item) => item._id);

      if (idsToMove.length) {
        const { householdId } = await getSession();
        const res = await apiMoveInventoryItems(householdId, idsToMove, destForApi);
        if (!res.ok) throw new Error(res.error);
      }

      setItems((prevItems) =>
        prevItems.map((item) => {
          if (displayCategory(item.category).toLowerCase() !== targetLower) return item;
          return { ...item, category: destForApi };
        })
      );

      if (activeCategory.toLowerCase() === targetLower) {
        setActiveCategory(moveToUncategorized ? UNCATEGORIZED_LABEL : (destForApi as string));
      }

      setDeleteDialog(null);
    } catch (err: any) {
      if (err?.message && !String(err.message).includes("Couldn't update categories")) {
        Alert.alert("Couldn't delete category", err.message || "Please try again.");
      }
    } finally {
      setCategoryBusy(false);
    }
  }, [deleteDialog, categories, items, persistCategories, activeCategory]);

  const updateDeleteDestination = useCallback((value: string) => {
    const sanitized = isUncategorizedLabel(value) ? UNCATEGORIZED_LABEL : sanitizeCategoryLabel(value);
    setDeleteDialog((state) => (state ? { ...state, destination: sanitized } : state));
  }, []);

  /* ---------------- selection / bulk ---------------- */

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);
  const toggleSelect = useCallback((id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleDeleteSelected = async () => {
    if (selectedIds.size === 0 || bulkBusy) return;
    const ids = Array.from(selectedIds);
    const idsSet = new Set(ids);
    try {
      setBulkBusy(true);
      const { householdId } = await getSession();
      const res = await apiDeleteInventoryItems(householdId, ids);
      if (!res.ok) throw new Error(res.error);
      setItems((prev) => prev.filter((item) => !idsSet.has(item._id)));
      clearSelection();
    } catch (err: any) {
      console.error("bulk delete error:", err?.message);
      Alert.alert("Couldn't delete items", err?.message || "Please try again.");
    } finally {
      setBulkBusy(false);
    }
  };
  const confirmDeleteSelected = () =>
    Alert.alert(
      "Delete selected items?",
      `This will remove ${selectedIds.size} item${selectedIds.size === 1 ? "" : "s"} from your inventory.`,
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete", style: "destructive", onPress: () => void handleDeleteSelected() },
      ]
    );

  const openMoveModal = () => {
    if (selectedIds.size === 0 || bulkBusy) return;
    setMoveModalVisible(true);
  };
  const moveSelectedToCategory = async (nextCategory: string | null) => {
    if (selectedIds.size === 0 || bulkBusy) return;
    const ids = Array.from(selectedIds);
    const idsSet = new Set(ids);
    const payload = nextCategory === null ? null : sanitizeCategoryLabel(nextCategory);
    try {
      setBulkBusy(true);
      const { householdId } = await getSession();
      const res = await apiMoveInventoryItems(householdId, ids, payload);
      if (!res.ok) throw new Error(res.error);
      const applied = res.data.category ?? payload ?? null;
      setItems((prev) =>
        prev.map((item) => (idsSet.has(item._id) ? { ...item, category: applied } : item))
      );
      clearSelection();
      setMoveModalVisible(false);
    } catch (err: any) {
      console.error("bulk move error:", err?.message);
      Alert.alert("Couldn't move items", err?.message || "Please try again.");
    } finally {
      setBulkBusy(false);
    }
  };

  const renderCategoryChip = (cat: string, allowMenu = true) => {
    const isAll = cat === ALL_CATEGORY_LABEL;
    const isActive = activeCategory === cat;
    const countValue = isAll ? totalItemCount : categoryCounts.get(cat) ?? 0;
    const label = `${cat} (${countValue})`;
    const longPressHandler =
      allowMenu && !isAll && !isUncategorizedLabel(cat) ? () => openCategoryMenu(cat) : undefined;
    return (
      <TouchableOpacity
        key={cat}
        style={[styles.categoryButton, isActive && styles.activeCategory]}
        onPress={() => setActiveCategory(cat)}
        onLongPress={longPressHandler}
        delayLongPress={250}
        disabled={categoryBusy && !isActive}
      >
        <Text style={[styles.categoryText, isActive && styles.activeCategoryText]}>{label}</Text>
      </TouchableOpacity>
    );
  };

  const submitNewCategoryDraft = useCallback(() => {
    const value = newCategoryDraft.trim();
    if (!value || categoryBusy) return;
    void createCategory(value, { select: true });
    setNewCategoryDraft("");
  }, [newCategoryDraft, categoryBusy, createCategory]);
  const addCategoryWidthStyle = useMemo(() => {
    const trimmedLength = newCategoryDraft.trim().length;
    if (trimmedLength >= 25) return styles.addCategoryButtonWide;
    if (trimmedLength >= 19) return styles.addCategoryButtonMid;
    if (trimmedLength >= 14) return styles.addCategoryButtonShort;
    return styles.addCategoryButton;
  }, [newCategoryDraft]);

  const renderAddCategoryInput = () => (
    <View style={[styles.categoryButton, addCategoryWidthStyle]}>
      <TouchableOpacity
        onPress={submitNewCategoryDraft}
        disabled={categoryBusy || !newCategoryDraft.trim()}
        style={styles.addCategoryIconButton}
        hitSlop={{ top: 6, right: 6, bottom: 6, left: 6 }}
      >
        <FontAwesome
          name="plus"
          size={12}
          color={categoryBusy || !newCategoryDraft.trim() ? "#9fb8ad" : "#2a8f78"}
        />
      </TouchableOpacity>
      <TextInput
        style={styles.addCategoryInput}
        value={newCategoryDraft}
        onChangeText={(text) => setNewCategoryDraft(text.slice(0, MAX_CATEGORY_LEN))}
        placeholder="New category"
        placeholderTextColor="#2a8f78"
        autoCapitalize="words"
        maxLength={MAX_CATEGORY_LEN}
        onSubmitEditing={submitNewCategoryDraft}
        editable={!categoryBusy}
        returnKeyType="done"
      />
    </View>
  );

  /* ---------------- UI ---------------- */

  if (loading) return <Text style={{ padding: 20 }}>Loading...</Text>;

  return (
    <View style={styles.container}>
      {/* Header */}
      <LinearGradient colors={["#0a5a51", "#2a8f78", "#6bd5a1"]} style={styles.headerGradient}>
        <Text style={styles.title}>My Inventory</Text>
        <View style={styles.searchContainer}>
          <FontAwesome name="search" size={16} color="#fff" style={{ marginHorizontal: 8 }} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search items..."
            placeholderTextColor="#cfe9df"
            value={searchQuery}
            onChangeText={setSearchQuery}
          />
        </View>
      </LinearGradient>

      {/* Category chips */}
      <View style={styles.categoryWrap}>
        <View style={styles.categoryStaticContainer}>
          <ScrollView
            horizontal
            style={styles.categoryStaticScroll}
            contentContainerStyle={styles.categoryStaticRow}
            showsHorizontalScrollIndicator={false}
            bounces={false}
          >
            {renderCategoryChip(ALL_CATEGORY_LABEL, false)}
            {renderCategoryChip(UNCATEGORIZED_LABEL, false)}
            {renderAddCategoryInput()}
          </ScrollView>
          {dynamicCategoryRows.length > 0 && (
            <TouchableOpacity
              style={styles.categoryToggle}
              onPress={() => setShowDynamicCategories((prev) => !prev)}
              accessibilityLabel={showDynamicCategories ? "Hide extra categories" : "Show extra categories"}
              accessibilityRole="button"
            >
              <FontAwesome name={showDynamicCategories ? "chevron-up" : "chevron-down"} size={16} color="#0f4339" />
            </TouchableOpacity>
          )}
        </View>
        {showDynamicCategories && dynamicCategoryRows.length > 0 && (
          <ScrollView
            horizontal
            style={styles.categoryDynamicScroll}
            contentContainerStyle={styles.categoryRows}
            showsHorizontalScrollIndicator={false}
            bounces={false}
          >
            {dynamicCategoryRows.map((row, rowIndex) => (
              <View key={`cat-row-${rowIndex}`} style={styles.categoryRow}>
                {row.map((cat) =>
                  renderCategoryChip(cat, categoryLowerSet.has(cat.toLowerCase()))
                )}
              </View>
            ))}
          </ScrollView>
        )}
      </View>

      {/* Grid */}
      <View style={styles.whiteFrame}>
        <FlatList
          data={visibleItems}
          keyExtractor={(it) => it._id}
          numColumns={2}
          columnWrapperStyle={{ gap: 12 }}
          contentContainerStyle={{ paddingBottom: listPadBottom, gap: 12 }}
          extraData={selectedIds}
          ListEmptyComponent={<Text style={{ padding: 20, textAlign: "center" }}>No items found</Text>}
          renderItem={({ item }) => {
            const img = item.productId?.image || null;
            const title = item.productId?.name || "Unnamed product";
            const brand = item.productId?.brand || "";
            const isSelected = selectedIds.has(item._id);
            return (
              <Pressable
                style={[styles.gridCard, isSelected && styles.gridCardSelected]}
                onPress={() => {
                  if (hasSelection) {
                    toggleSelect(item._id);
                  } else {
                    openItemDetails(item);
                  }
                }}
                onLongPress={() => toggleSelect(item._id)}
              >
                <TouchableOpacity onPress={() => toggleSelect(item._id)} style={styles.selectIcon} hitSlop={12}>
                  <FontAwesome
                    name={isSelected ? "check-circle" : "circle-o"}
                    size={20}
                    color={isSelected ? "#2a8f78" : "#a8c2b7"}
                  />
                </TouchableOpacity>

                {img ? (
                  <Image source={{ uri: img }} style={styles.gridImg} />
                ) : (
                  <View style={[styles.gridImg, styles.imgPlaceholder]}>
                    <FontAwesome name="cube" size={18} color="#7da898" />
                  </View>
                )}

                <Text style={styles.gridTitle} numberOfLines={2}>{title}</Text>
                {!!brand && <Text style={styles.gridBrand} numberOfLines={1}>{brand}</Text>}
                <View style={{ height: 6 }} />
                <Text style={styles.gridMeta}>Qty: {item.quantity}</Text>
                {!!item.category && <Text style={styles.gridMeta}>Category: {item.category}</Text>}
              </Pressable>
            );
          }}
        />
      </View>

      {showPermissionNote ? (
        <Text style={styles.permissionNote}>Ask your household creator for access.</Text>
      ) : null}

      {hasSelection && (
        <View style={[styles.bulkBar, { bottom: Math.max(24, insets.bottom + 72) }]}>
          <Text style={styles.bulkCount}>{selectionCount} selected</Text>
          <View style={styles.bulkActions}>
            <TouchableOpacity
              style={[styles.bulkAction, styles.bulkActionMove, bulkBusy && styles.bulkActionDisabled]}
              onPress={openMoveModal}
              disabled={bulkBusy}
            >
              <Text style={styles.bulkActionText}>Move</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.bulkAction, styles.bulkActionDelete, bulkBusy && styles.bulkActionDisabled]}
              onPress={confirmDeleteSelected}
              disabled={bulkBusy}
            >
              <Text style={styles.bulkActionText}>Delete</Text>
            </TouchableOpacity>
          </View>
        </View>
      )}

      {!hasSelection && (
        <TouchableOpacity
          style={[
            styles.fab,
            { bottom: Math.max(24, insets.bottom + 72) },
            !canManualAdd && styles.fabDisabled,
          ]}
          onPress={handleManualAddPress}
          accessibilityLabel="Add item manually"
        >
          <FontAwesome name="plus" size={28} color="#fff" />
        </TouchableOpacity>
      )}

      {/* Category context menu */}
      <Modal transparent visible={categoryMenu.visible} animationType="fade" onRequestClose={closeCategoryMenu}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={[styles.modalTitle, { marginBottom: 12 }]}>{categoryMenu.target}</Text>
            <TouchableOpacity
              style={[styles.sheetItem, styles.modalMenuButton, categoryBusy && styles.modalItemDisabled]}
              onPress={() => {
                if (!categoryBusy && categoryMenu.target) startRenameCategory(categoryMenu.target);
              }}
              disabled={categoryBusy}
            >
              <Text style={[styles.sheetItemText, styles.modalMenuText]}>Rename</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.sheetItem, styles.modalMenuButton, categoryBusy && styles.modalItemDisabled]}
              onPress={() => {
                if (!categoryBusy && categoryMenu.target) startDeleteCategory(categoryMenu.target);
              }}
              disabled={categoryBusy}
            >
              <Text style={[styles.sheetItemText, styles.modalMenuText, { color: "#b91c1c" }]}>Delete</Text>
            </TouchableOpacity>
            <TouchableOpacity style={[styles.sheetItem, styles.modalMenuButton, { marginTop: 6 }]} onPress={closeCategoryMenu}>
              <Text style={[styles.sheetItemText, styles.modalMenuText, { color: "#2a8f78", fontWeight: "700" }]}>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Rename */}
      <Modal transparent visible={!!renameDialog} animationType="fade" onRequestClose={() => setRenameDialog(null)}>
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Rename category</Text>
            <TextInput
              style={styles.modalTextInput}
              value={renameDialog?.value ?? ""}
              onChangeText={(text) =>
                setRenameDialog((state) => (state ? { ...state, value: text.slice(0, MAX_CATEGORY_LEN) } : state))
              }
              placeholder="New name"
              placeholderTextColor="#4c6b61"
              autoCapitalize="words"
              autoFocus
              maxLength={MAX_CATEGORY_LEN}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (!categoryBusy) void submitRenameCategory();
              }}
            />
            <View style={styles.modalActionsRow}>
              <TouchableOpacity style={styles.modalBtn} onPress={() => setRenameDialog(null)}>
                <Text>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalBtn, styles.modalBtnPrimary, categoryBusy && styles.modalBtnDisabled]}
                onPress={() => {
                  if (!categoryBusy) void submitRenameCategory();
                }}
                disabled={categoryBusy}
              >
                <Text style={styles.modalBtnPrimaryText}>Save</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Delete */}
      <Modal transparent visible={!!deleteDialog} animationType="fade" onRequestClose={() => setDeleteDialog(null)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, styles.deleteModalContent]}>
            <Text style={styles.modalTitle}>
              {deleteDialog?.target ? `Delete category: ${deleteDialog.target}` : "Delete category"}
            </Text>
            <Text style={styles.modalBodyText}>
              {deleteDialog?.target
                ? `Move items from ${deleteDialog.target} to a different category.`
                : "Move items to a different category."}
            </Text>
            <ScrollView style={{ maxHeight: 240 }} showsVerticalScrollIndicator={false}>
              <TouchableOpacity
                style={[styles.sheetItem, styles.destinationItem, categoryBusy && styles.modalItemDisabled]}
                onPress={() => updateDeleteDestination(UNCATEGORIZED_LABEL)}
                disabled={categoryBusy}
              >
                <Text style={styles.sheetItemText}>{UNCATEGORIZED_LABEL}</Text>
                {deleteDialog?.destination === UNCATEGORIZED_LABEL ? (
                  <FontAwesome name="check" size={14} color="#0f4339" />
                ) : null}
              </TouchableOpacity>
              {deleteOptions.map((option) => (
                <TouchableOpacity
                  key={option}
                  style={[styles.sheetItem, styles.destinationItem, categoryBusy && styles.modalItemDisabled]}
                  onPress={() => updateDeleteDestination(option)}
                  disabled={categoryBusy}
                >
                  <Text style={styles.sheetItemText}>{option}</Text>
                  {deleteDialog?.destination === option ? (
                    <FontAwesome name="check" size={14} color="#0f4339" />
                  ) : null}
                </TouchableOpacity>
              ))}
            </ScrollView>
            <View style={styles.modalActionsStack}>
              <TouchableOpacity style={[styles.modalBtn, styles.modalBtnFullWidth]} onPress={() => setDeleteDialog(null)}>
                <Text>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[
                  styles.modalBtn,
                  styles.modalBtnDestructive,
                  styles.modalBtnFullWidth,
                  categoryBusy && styles.modalBtnDisabled,
                ]}
                onPress={() => {
                  if (!categoryBusy) void submitDeleteCategory();
                }}
                disabled={categoryBusy}
              >
                <Text style={styles.modalBtnDestructiveText}>Confirm delete and move items to selected category</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>

      {/* Move modal */}
      <Modal transparent visible={moveModalVisible} animationType="fade" onRequestClose={() => setMoveModalVisible(false)}>
        <View style={styles.modalOverlay}>
          <View style={[styles.modalContent, styles.moveModalCard]}>
            <Text style={styles.modalTitle}>Move to category</Text>
            <ScrollView style={{ maxHeight: 260 }} showsVerticalScrollIndicator={false}>
              <TouchableOpacity style={styles.sheetItem} onPress={() => moveSelectedToCategory(null)} disabled={bulkBusy}>
                <Text style={styles.sheetItemText}>Uncategorized</Text>
              </TouchableOpacity>
              {categories
                .filter((cat) => !isUncategorizedLabel(cat))
                .map((cat) => (
                  <TouchableOpacity key={cat} style={styles.sheetItem} onPress={() => moveSelectedToCategory(cat)} disabled={bulkBusy}>
                    <Text style={styles.sheetItemText}>{cat}</Text>
                  </TouchableOpacity>
                ))}
            </ScrollView>
            <TouchableOpacity style={[styles.modalBtn, { marginTop: 12 }]} onPress={() => setMoveModalVisible(false)}>
              <Text>Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Unified item sheet */}
      <ItemFormSheet
        visible={sheet.visible}
        mode={sheet.mode}
      item={sheet.item}
      categories={filteredCategories}
      categoryBusy={categoryBusy}
      canEdit={canEditItems}
      canAddManual={canManualAdd}
      onClose={() => setSheet((s) => ({ ...s, visible: false }))}
      onRequestMode={handleRequestMode}
      onCreateCategory={createCategory}
      onDeleteCategory={(name) => startDeleteCategory(name)}
      onAdded={async () => {
        setSheet({ visible: false, mode: "manual", item: null });
        await fetchInventory({ silent: true });
      }}
      onUpdated={(updated) => {
        const ensuredAddedVia: InventoryItem["addedVia"] =
          updated.addedVia ?? (updated.productId?.source === "manual" ? "manual" : undefined);
        const normalized: InventoryItem = ensuredAddedVia ? { ...updated, addedVia: ensuredAddedVia } : updated;
        setItems((prev) => prev.map((it) => (it._id === normalized._id ? normalized : it)));
        setSheet({ visible: false, mode: "view", item: normalized });
      }}
      reminderDefaults={prefDefaults}
      ensurePermission={ensurePermissionFor}
    />
    </View>
  );
}

/* ---------------- ItemFormSheet (shared UI: manual/view/edit) ---------------- */

function ItemFormSheet(props: {
  visible: boolean;
  mode: "manual" | "view" | "edit";
  item: InventoryItem | null;
  categories: string[];
  categoryBusy: boolean;
  canEdit: boolean;
  canAddManual: boolean;
  reminderDefaults: { leadDays: number; cadence: ReminderCadence };
  onCreateCategory: (name: string, opts?: { select?: boolean }) => Promise<string | null>;
  onDeleteCategory: (name: string) => void;
  onRequestMode: (mode: "manual" | "view" | "edit") => void;
  onClose: () => void;
  onAdded: () => void;
  onUpdated: (updated: InventoryItem) => void;
  ensurePermission?: (permission: PermissionKey) => Promise<boolean>;
}) {
  const {
    visible, mode, item, categories, categoryBusy, canEdit, canAddManual, reminderDefaults,
    onCreateCategory, onDeleteCategory, onRequestMode, onClose,
    onAdded, onUpdated, ensurePermission
  } = props;

  // local draft
  const [row, setRow] = useState<FormRow>(emptyFormRow);
  const [showNutrition, setShowNutrition] = useState(true);

  // overlays
  const [catSheet, setCatSheet] = useState<{ visible: boolean; search: string; newName: string }>({ visible: false, search: "", newName: "" });
  const [remSheet, setRemSheet] = useState<{ visible: boolean; mode: "lead" | "cadence" }>({ visible: false, mode: "lead" });
  const [iosPicker, setIosPicker] = useState<{ visible: boolean; index: number; date: Date }>({ visible: false, index: 0, date: new Date() });
  const [photoSheetVisible, setPhotoSheetVisible] = useState(false);
  const prefDefaultsRef = useRef(reminderDefaults);

  useEffect(() => {
    prefDefaultsRef.current = reminderDefaults;
  }, [reminderDefaults]);
  const readOnly = mode === "view";
  const productData = item?.productId ?? null;
  const productSource = productData?.source ?? null;
  const itemAddedVia = item?.addedVia ?? (productSource === "manual" ? "manual" : "scanner");
  const canEditProduct = mode === "manual" || itemAddedVia === "manual";
  const productReadOnly = readOnly || !canEditProduct;
  const detailPerServing = toNutriValues(productData?.perServing);
  const detailPerHundred = toNutriValues(productData?.per100g);
  const detailHasPerServing = hasNutritionValues(detailPerServing);
  const detailHasPerHundred = hasNutritionValues(detailPerHundred);
  const detailNutritionValues = detailHasPerServing ? detailPerServing : detailPerHundred;
  const detailHasNutrition = detailHasPerServing || detailHasPerHundred;
  const detailNutritionBasis = detailHasPerServing ? "per serving" : "per 100g";
  const detailServingSizeText = detailHasPerServing
    ? productData?.servingSizeText ?? undefined
    : detailHasPerHundred
    ? "Serving size per 100g"
    : undefined;

  // hydrate when opened / mode or item changes
  useEffect(() => {
    if (!visible) return;
    if (mode === "manual") {
      setRow({
        ...emptyFormRow,
        reminderLeadDays: prefDefaultsRef.current.leadDays,
        reminderCadence: prefDefaultsRef.current.cadence,
      });
      setShowNutrition(true);
      return;
    }
    // view/edit -> seed from item
    const product = item?.productId ?? null;
    const manual = itemAddedVia === "manual" || (product?.source ?? null) === "manual";
    const perServing = toNutriValues(product?.perServing);
    const perHundred = toNutriValues(product?.per100g);
    const manualHasPerServing = hasNutritionValues(perServing);
    const manualHasPerHundred = hasNutritionValues(perHundred);
    const sanitizedDates = ensureArrayLen(
      (item?.expiryDates ?? []).map((value) => {
        if (!value) return null;
        const d = parseISODate(value);
        return Number.isNaN(d.getTime()) ? null : fmtISODate(d);
      }),
      item?.quantity ?? 1,
      null
    );
    const nonNullDates = sanitizedDates.filter((d): d is ISODate => !!d);
    const sameExpiryForAll = sanitizedDates.length <= 1 || (nonNullDates.length > 0 && new Set(nonNullDates).size === 1);

    setRow({
      name: product?.name || "",
      brand: product?.brand || "",
      image: product?.image || null,
      count: item?.quantity ?? 1,
      sameExpiryForAll,
      expiryDates: sanitizedDates,
      category: displayCategory(item?.category),
      reminderLeadDays: (item?.reminderLeadDays as any) ?? null,
      reminderCadence: (item?.reminderCadence as any) ?? "once",
      servingSizeText: product?.servingSizeText ?? null,
      perServing,
    });
    setShowNutrition(manual ? (manualHasPerServing || manualHasPerHundred) : detailHasNutrition);
  }, [visible, mode, item, detailHasNutrition, itemAddedVia]);

  const closeAllInline = () => {
    setCatSheet({ visible: false, search: "", newName: "" });
    setRemSheet({ visible: false, mode: "lead" });
    setIosPicker((s) => ({ ...s, visible: false }));
    setPhotoSheetVisible(false);
  };

  const openDatePicker = (index: number, current?: string | null) => {
    const initial = current ? parseISODate(current) : new Date();
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        mode: "date",
        value: initial,
        onChange: (e: DateTimePickerEvent, d?: Date) => {
          if (e.type !== "dismissed" && d) applyPickedDate(index, d);
        },
      });
    } else {
      setIosPicker({ visible: true, index, date: initial });
    }
  };

  const applyPickedDate = (idx: number, date: Date) => {
    const iso = fmtISODate(date);
    setRow((r) => {
      if (r.sameExpiryForAll) {
        return { ...r, expiryDates: ensureArrayLen([], r.count, iso) };
      }
      const next = r.expiryDates.slice();
      next[idx] = iso;
      return { ...r, expiryDates: next };
    });
  };

  const incCount = () =>
    setRow((r) => {
      const nextCount = r.count + 1;
      const seed = r.sameExpiryForAll ? r.expiryDates[0] ?? null : null;
      const nextDates = r.sameExpiryForAll ? ensureArrayLen([], nextCount, seed) : [...r.expiryDates, null];
      return { ...r, count: nextCount, expiryDates: nextDates };
    });

  const decCount = () =>
    setRow((r) => {
      const nextCount = Math.max(1, r.count - 1);
      const nextDates = r.expiryDates.slice(0, nextCount);
      return { ...r, count: nextCount, expiryDates: nextDates };
    });

  const setSameForAll = (same: boolean) =>
    setRow((r) => {
      let nextDates = r.expiryDates.slice();
      if (same) {
        const known = r.expiryDates.filter(Boolean) as ISODate[];
        const seed = known.length > 0 ? known.reduce((a, b) => (a < b ? a : b)) : null;
        nextDates = ensureArrayLen([], r.count, seed);
      } else {
        nextDates = ensureArrayLen(r.expiryDates, r.count, null);
      }
      return { ...r, sameExpiryForAll: same, expiryDates: nextDates };
    });

  const openCategorySheet = () => setCatSheet((s) => ({ ...s, visible: true }));
  const closeCategorySheet = () => setCatSheet({ visible: false, search: "", newName: "" });

  const selectCategory = (name: string) => {
    const label = displayCategory(name);
    setRow((r) => ({ ...r, category: label }));
    closeCategorySheet();
  };

  const addCategory = async () => {
    if (categoryBusy) return;
    const value = catSheet.newName.trim();
    if (!value) return;
    setCatSheet((s) => ({ ...s, newName: "" }));
    const created = await onCreateCategory(value);
    if (created) selectCategory(created);
  };

  const openReminderSheet = (kind: "lead" | "cadence") => {
    if (readOnly) return;
    setRow((current) => {
      if (!current) return current;
      if (kind === "lead" && current.reminderLeadDays == null) {
        return {
          ...current,
          reminderLeadDays: prefDefaultsRef.current.leadDays,
          reminderCadence: current.reminderCadence ?? prefDefaultsRef.current.cadence,
        };
      }
      if (kind === "cadence" && !current.reminderCadence) {
        return { ...current, reminderCadence: prefDefaultsRef.current.cadence };
      }
      return current;
    });
    setRemSheet({ visible: true, mode: kind });
  };
  const applyReminderChoice = (choice: number | null | ReminderCadence, kind: "lead" | "cadence") => {
    setRow((current) => {
      if (!current) return current;
      if (kind === "lead") {
        const previousLead = current.reminderLeadDays ?? null;
        const nextLead = choice as number | null;
        return {
          ...current,
          reminderLeadDays: nextLead,
          reminderCadence:
            previousLead === null && nextLead !== null
              ? prefDefaultsRef.current.cadence
              : current.reminderCadence,
        };
      }
      return { ...current, reminderCadence: choice as ReminderCadence };
    });
  };

  const openPhotoSheet = () => setPhotoSheetVisible(true);
  const closePhotoSheet = () => setPhotoSheetVisible(false);
  const chooseFromLibrary = async () => {
    try {
      const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!perm.granted) return closePhotoSheet();
      const res = await ImagePicker.launchImageLibraryAsync({
        ...pickerMediaProp(),
        quality: 0.85,
        allowsEditing: true,
        aspect: [1, 1],
      });
      if (!res.canceled && res.assets?.length) {
        setRow((r) => ({ ...r, image: res.assets[0].uri }));
      }
    } finally {
      closePhotoSheet();
    }
  };
  const takePhoto = async () => {
    try {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) return closePhotoSheet();
      const res = await ImagePicker.launchCameraAsync({
        ...pickerMediaProp(),
        quality: 0.85,
        allowsEditing: true,
        aspect: [1, 1],
      });
      if (!res.canceled && res.assets?.length) {
        setRow((r) => ({ ...r, image: res.assets[0].uri }));
      }
    } finally {
      closePhotoSheet();
    }
  };
  const removePhoto = () => {
    setRow((r) => ({ ...r, image: null }));
    closePhotoSheet();
  };

  // submit handlers
  const addManualToList = async () => {
    if (ensurePermission) {
      const allowed = await ensurePermission("canAddManual");
      if (!allowed) {
        Alert.alert("Permission required", "Ask your household creator for access.");
        return;
      }
    }
    const name = row.name.trim();
    const brand = row.brand.trim();
    if (!name) return;

    try {
      const { householdId } = await getSession();

      // upload local image if needed
      let imageUrl: string | undefined = row.image ?? undefined;
      const isLocal = imageUrl && !/^https?:\/\//i.test(imageUrl) && !imageUrl.startsWith("data:");
      if (isLocal && imageUrl) {
        const up = await apiUploadImage(imageUrl);
        if (!up.ok) throw new Error(up.error ?? "Image upload failed");
        if (!up.data?.url) throw new Error("Image upload failed");
        imageUrl = up.data.url;
      }

      // clean nutrition
      const perServingCleanEntries = Object.entries(row.perServing || {}).filter(
        ([, v]) => typeof v === "number" && Number.isFinite(v as number)
      );
      const perServingClean =
        perServingCleanEntries.length > 0
          ? (Object.fromEntries(perServingCleanEntries) as NutriValues)
          : undefined;

      // clean dates
      const expiryDatesClean = (row.expiryDates || []).filter((d): d is ISODate => !!d && !isNaN(Date.parse(d)));

      // category
      const normalizedCategory = row.category && !isUncategorizedLabel(row.category) ? row.category : null;

      const payload: Parameters<typeof apiManualAddInventory>[0] = {
        householdId,
        product: {
          name,
          brand: brand || undefined,
          image: imageUrl ?? null,
          servingSizeText: row.servingSizeText || undefined,
          perServing: perServingClean,
        },
        item: {
          quantity: Math.max(1, row.count),
          expiryDates: expiryDatesClean,
          category: normalizedCategory,
          reminderLeadDays: row.reminderLeadDays ?? null,
          reminderCadence: row.reminderCadence ?? "once",
          addedVia: "manual",
        },
      };

      const res = await apiManualAddInventory(payload);
      if (!res?.ok) throw new Error(res?.error || "Server rejected request");

      onAdded();
    } catch (e: any) {
      console.error("addManualToList error:", e?.message);
      Alert.alert("Couldn't add item", e?.message || "Please try again.");
    }
  };

  const updateExisting = async () => {
    if (!item) return;
    if (ensurePermission) {
      const allowed = await ensurePermission("canEdit");
      if (!allowed) {
        Alert.alert("Permission required", "Ask your household creator for access.");
        return;
      }
    }
    const trimmedName = row.name.trim();
    if (!trimmedName) {
      Alert.alert("Name required", "Please provide a name for this item.");
      return;
    }
    try {
      const { householdId } = await getSession();
      const normalizedCategory = row.category && !isUncategorizedLabel(row.category) ? row.category : null;

      const res = await apiUpdateInventoryItem(householdId, item._id, {
        quantity: row.count,
        category: normalizedCategory,
        expiryDates: row.expiryDates,
        product: canEditProduct ? {
          name: trimmedName,
          brand: row.brand?.trim() ? row.brand.trim() : null,
          servingSizeText: row.servingSizeText?.trim() || null,
          perServing: showNutrition ? nutriValuesToRecord(row.perServing || {}) : {},
        } : undefined,
        reminderLeadDays: row.reminderLeadDays ?? null,
        reminderCadence: row.reminderCadence ?? "once",
      });
      if (!res.ok) throw new Error(res.error);
      onUpdated(res.data.item);
    } catch (err: any) {
      Alert.alert("Couldn't update item", err?.message || "Please try again.");
    }
  };

  const closeSheet = () => {
    closeAllInline();
    onClose();
  };

  return (
    <Modal transparent visible={visible} animationType="slide" onRequestClose={closeSheet}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} keyboardVerticalOffset={24} style={styles.sheetOverlay}>
        <TouchableWithoutFeedback onPress={closeSheet}>
          <View style={styles.backdrop} />
        </TouchableWithoutFeedback>

        <View style={[styles.sheetCard, styles.sheetCardLarge]}>
          <View style={styles.sheetHandle} />

          <ScrollView keyboardShouldPersistTaps="always" contentContainerStyle={{ paddingBottom: 16 }} showsVerticalScrollIndicator={false}>
            {/* Card body */}
            <View style={styles.itemCard}>
              {/* image */}
              {row.image ? (
                <Pressable onPress={!productReadOnly ? openPhotoSheet : undefined}>
                  <Image source={{ uri: row.image }} style={styles.rowImg} />
                </Pressable>
              ) : (
                <Pressable
                  onPress={!readOnly ? openPhotoSheet : undefined}
                  style={[styles.rowImg, styles.thumbPlaceholder, { alignSelf: "center" }]}
                  disabled={productReadOnly}
                >
                  <FontAwesome name="camera" size={20} color="#7da898" />
                </Pressable>
              )}

              {/* inputs */}
              <TextInput
                editable={!productReadOnly}
                value={row.name}
                onChangeText={(v) => setRow((r) => ({ ...r, name: v.slice(0, MAX_PRODUCT_FIELD_LEN) }))}
                placeholder="Product name"
                placeholderTextColor="#7da898"
                style={[styles.rowName, styles.inputAsTitle, productReadOnly && { opacity: 0.8 } ]}
                maxLength={MAX_PRODUCT_FIELD_LEN}
              />
              <TextInput
                editable={!productReadOnly}
                value={row.brand}
                onChangeText={(v) => setRow((r) => ({ ...r, brand: v.slice(0, MAX_PRODUCT_FIELD_LEN) }))}
                placeholder="Brand"
                placeholderTextColor="#7da898"
                style={[styles.rowBrand, styles.inputAsBrand, productReadOnly && { opacity: 0.8 } ]}
                maxLength={MAX_PRODUCT_FIELD_LEN}
              />

              {/* serving size (manual/info) */}
              <TextInput
                editable={!productReadOnly}
                value={row.servingSizeText || ""}
                onChangeText={(v) => setRow((r) => ({ ...r, servingSizeText: v.slice(0, MAX_PRODUCT_FIELD_LEN) }))}
                placeholder="Serving size (e.g. 1 cup / 240 ml)"
                placeholderTextColor="#7da898"
                style={[styles.inputAsBrand, productReadOnly && { opacity: 0.8 }]}
                maxLength={MAX_PRODUCT_FIELD_LEN}
              />

              {/* quantity */}
              <View style={styles.qtyWrap}>
                <Pressable onPress={!readOnly ? decCount : undefined} style={styles.qtyBtn} disabled={readOnly}>
                  <Text style={styles.qtyBtnText}>−</Text>
                </Pressable>
                <Text style={styles.qtyNum}>{row.count}</Text>
                <Pressable onPress={!readOnly ? incCount : undefined} style={styles.qtyBtn} disabled={readOnly}>
                  <Text style={styles.qtyBtnText}>+</Text>
                </Pressable>
              </View>

              {/* category */}
              <View style={styles.catRow}>
                <Text style={styles.catLabel}>Category</Text>
                <Pressable onPress={!readOnly ? openCategorySheet : undefined} style={styles.catPill} disabled={readOnly}>
                  <Text style={styles.catPillText} numberOfLines={1} ellipsizeMode="tail">
                    {row.category ?? "Select category"}
                  </Text>
                  {!readOnly && <FontAwesome name="chevron-down" size={12} color="#0f4339" />}
                </Pressable>
              </View>

              {/* reminders */}
              <View style={styles.reminderWrap}>
                <View style={styles.remRow}>
                  <Text style={styles.remLabel}>Remind me</Text>
                  <Pressable onPress={!readOnly ? () => openReminderSheet("lead") : undefined} style={styles.selectBtn} disabled={readOnly}>
                    <Text style={styles.selectBtnText}>{labelForLead(row.reminderLeadDays ?? null)}</Text>
                  </Pressable>
                </View>
                <View style={styles.remRow}>
                  <Text style={styles.remLabel}>How often</Text>
                  <Pressable onPress={!readOnly ? () => openReminderSheet("cadence") : undefined} style={styles.selectBtn} disabled={readOnly}>
                    <Text style={styles.selectBtnText}>{labelForCadence(row.reminderCadence)}</Text>
                  </Pressable>
                </View>
              </View>

              {/* expiry */}
              <View style={styles.expiryWrap}>
                <View style={styles.sameRow}>
                  <Text style={styles.sameLabel}>Same expiry date</Text>
                  <Switch value={row.sameExpiryForAll} onValueChange={setSameForAll} disabled={readOnly} />
                </View>

                {row.sameExpiryForAll ? (
                  <DateField label="Expiring date" value={row.expiryDates[0]} onPress={() => openDatePicker(0, row.expiryDates[0])} disabled={readOnly} />
                ) : (
                  Array.from({ length: row.count }).map((_, i) => (
                    <DateField
                      key={`row-${i}`}
                      label={`Item ${i + 1} - Expiring date`}
                      value={row.expiryDates[i]}
                      onPress={() => openDatePicker(i, row.expiryDates[i])}
                      disabled={readOnly}
                    />
                  ))
                )}
              </View>

              {/* nutrition toggle + editor */}
              {canEditProduct && (
                <View style={[styles.sameRow, { marginTop: isz(8) }]}>
                  <Text style={styles.sameLabel}>Include nutritional details</Text>
                  <Switch
                    value={showNutrition}
                    onValueChange={(v) => {
                      if (readOnly) return;
                      setShowNutrition(v);
                      if (!v) setRow((r) => ({ ...r, perServing: {} }));
                    }}
                    disabled={productReadOnly}
                  />
                </View>
              )}

              {showNutrition && (
                <View style={{ alignSelf: "stretch", marginTop: isz(10) }}>
                  {canEditProduct ? (
                    <EditableNutritionFacts
                      n={row.perServing || {}}
                      onChange={(v) => setRow((r) => ({ ...r, perServing: v }))}
                      readOnly={readOnly}
                    />
                  ) : detailHasNutrition ? (
                    <NutritionFacts
                      n={detailNutritionValues}
                      basisText={detailNutritionBasis}
                      servingSizeText={detailServingSizeText}
                    />
                  ) : (
                    <Text style={styles.detailHint}>Nutrition data not available.</Text>
                  )}
                </View>
              )}
            </View>
          </ScrollView>

          {/* Actions */}
          <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 12, marginTop: 8 }}>
            {mode === "manual" && (
              <>
                <Pressable onPress={closeSheet} style={styles.modalBtn}>
                  <Text style={styles.pillTextSize}>Cancel</Text>
                </Pressable>
                <Pressable
                  onPress={addManualToList}
                  style={[styles.modalBtn, styles.modalBtnPrimary, !canAddManual && styles.modalBtnDisabled]}
                  disabled={!canAddManual}
                >
                  <Text
                    style={[
                      styles.pillTextSize,
                      canAddManual ? { color: "white", fontWeight: "700" } : { color: "#0f4339", fontWeight: "700" },
                    ]}
                  >
                    {canAddManual ? "Add to inventory" : "You do not have permission to add items."}
                  </Text>
                </Pressable>
              </>
            )}

            {mode === "view" && (
              <>
                <Pressable onPress={closeSheet} style={styles.modalBtn}>
                  <Text style={styles.pillTextSize}>Close</Text>
                </Pressable>
                <Pressable
                  onPress={canEdit ? () => onRequestMode("edit") : undefined}
                  style={[styles.modalBtn, canEdit ? styles.modalBtnPrimary : styles.modalBtnDisabled]}
                  disabled={!canEdit}
                >
                  <Text
                    style={[
                      styles.pillTextSize,
                      canEdit ? { color: "white", fontWeight: "700" } : { color: "#0f4339", fontWeight: "700" },
                    ]}
                  >
                    {canEdit ? "Modify" : "You do not have permission to edit items."}
                  </Text>
                </Pressable>
              </>
            )}

            {mode === "edit" && (
              <>
                <Pressable onPress={() => onRequestMode("view")} style={styles.modalBtn}>
                  <Text style={styles.pillTextSize}>Discard Changes</Text>
                </Pressable>
                <Pressable onPress={updateExisting} style={[styles.modalBtn, styles.modalBtnPrimary]}>
                  <Text style={[styles.pillTextSize, { color: "white", fontWeight: "700" }]}>Update Changes</Text>
                </Pressable>
              </>
            )}
          </View>
          {mode === "manual" && !canAddManual ? (
            <Text style={styles.sheetPermissionNote}>Ask your household creator for access.</Text>
          ) : null}
          {mode === "view" && !canEdit ? (
            <Text style={styles.sheetPermissionNote}>Ask your household creator for access.</Text>
          ) : null}

          {/* ---------- Inline overlays ---------- */}

          {/* Category sheet */}
          {catSheet.visible && (
            <View style={styles.inlineOverlay}>
              <Pressable style={styles.inlineOverlayBg} onPress={closeCategorySheet} />
              <View style={styles.sheetCard}>
                <View style={styles.sheetHandle} />
                <Text style={styles.sheetTitle}>Select a category</Text>

                <FlatList
                  data={categories}
                  keyExtractor={(c) => c}
                  keyboardShouldPersistTaps="handled"
                  style={{ maxHeight: 260 }}
                  ItemSeparatorComponent={() => <View style={{ height: 6 }} />}
                  renderItem={({ item: cat }) => {
                    const selected = displayCategory(row.category) === cat;
                    const isProtected = isUncategorizedLabel(cat);
                    const trashColor = isProtected ? "#94a3a5" : "#b91c1c";
                    return (
                      <Pressable onPress={() => selectCategory(cat)} style={[styles.sheetItem, selected && styles.sheetItemSelected]}>
                        <Text style={styles.sheetItemText} numberOfLines={1}>{cat}</Text>
                        <View style={styles.sheetItemRight}>
                          {selected ? <FontAwesome name="check" size={14} color="#0f4339" /> : null}
                          {!isProtected && !readOnly && (
                            <Pressable
                              onPress={() => {
                                closeCategorySheet();
                                onDeleteCategory(cat);
                              }}
                              style={[styles.sheetTrashBtn, (isProtected || categoryBusy) && styles.sheetTrashBtnDisabled]}
                              hitSlop={8}
                              disabled={isProtected || categoryBusy}
                            >
                              <FontAwesome name="trash" size={14} color={trashColor} />
                            </Pressable>
                          )}
                        </View>
                      </Pressable>
                    );
                  }}
                />

                {!readOnly && (
                  <View style={styles.sheetAddRow}>
                    <TextInput
                      value={catSheet.newName}
                      onChangeText={(v) => setCatSheet((s) => ({ ...s, newName: v.slice(0, MAX_CATEGORY_LEN) }))}
                      placeholder="New category name"
                      placeholderTextColor="#9fb8ad"
                      style={styles.sheetAddInput}
                      maxLength={MAX_CATEGORY_LEN}
                      returnKeyType="done"
                      onSubmitEditing={() => void addCategory()}
                    />
                    <Pressable onPress={() => void addCategory()} style={styles.sheetAddBtn}>
                      <Text style={styles.sheetAddBtnText}>Add</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            </View>
          )}

          {/* Reminder sheet */}
          {remSheet.visible && (
            <View style={styles.inlineOverlay}>
              <Pressable style={styles.inlineOverlayBg} onPress={() => setRemSheet((s) => ({ ...s, visible: false }))} />
              <View style={styles.sheetCard}>
                <View style={styles.sheetHandle} />
                <Text style={styles.sheetTitle}>{remSheet.mode === "lead" ? "Remind me" : "How often"}</Text>

                {(remSheet.mode === "lead" ? REMIND_LEADS : REMIND_CADENCE).map((opt) => {
                  const value = opt.value;
                  const key = remSheet.mode === "lead" ? String(value) : value;
                  const label = opt.label;
                  const onPress = () => {
                    if (remSheet.mode === "lead") {
                      applyReminderChoice(value as number | null, "lead");
                    } else {
                      applyReminderChoice(value as ReminderCadence, "cadence");
                    }
                    setRemSheet((s) => ({ ...s, visible: false }));
                  };
                  return (
                    <Pressable key={key} style={styles.sheetItem} onPress={onPress} disabled={readOnly}>
                      <Text style={styles.sheetItemText}>{label}</Text>
                    </Pressable>
                  );
                })}

                <Pressable style={[styles.sheetItem, { marginTop: 6 }]} onPress={() => setRemSheet((s) => ({ ...s, visible: false }))}>
                  <Text style={[styles.sheetItemText, { color: "#2a8f78", fontWeight: "700" }]}>Cancel</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* Photo action sheet */}
          {photoSheetVisible && (
            <View style={styles.inlineOverlay}>
              <Pressable style={styles.inlineOverlayBg} onPress={closePhotoSheet} />
              <View style={styles.sheetCard}>
                <View style={styles.sheetHandle} />
                <Text style={styles.sheetTitle}>Product image</Text>

                <Pressable style={styles.sheetItem} onPress={takePhoto} disabled={productReadOnly}>
                  <Text style={styles.sheetItemText}>Take a photo</Text>
                  <FontAwesome name="camera" size={16} color="#0f4339" />
                </Pressable>

                <Pressable style={styles.sheetItem} onPress={chooseFromLibrary} disabled={productReadOnly}>
                  <Text style={styles.sheetItemText}>Choose from library</Text>
                  <FontAwesome name="photo" size={16} color="#0f4339" />
                </Pressable>

                {row.image && !readOnly && (
                  <Pressable style={styles.sheetItem} onPress={removePhoto}>
                    <Text style={[styles.sheetItemText, { color: "#b91c1c" }]}>Remove photo</Text>
                    <FontAwesome name="trash" size={16} color="#b91c1c" />
                  </Pressable>
                )}

                <Pressable style={[styles.sheetItem, { marginTop: 6 }]} onPress={closePhotoSheet}>
                  <Text style={[styles.sheetItemText, { color: "#2a8f78", fontWeight: "700" }]}>Close</Text>
                </Pressable>
              </View>
            </View>
          )}

          {/* iOS Date picker */}
          {iosPicker.visible && Platform.OS === "ios" && (
            <View style={styles.inlineOverlay}>
              <Pressable style={styles.inlineOverlayBg} onPress={() => setIosPicker((s) => ({ ...s, visible: false }))} />
              <View style={styles.sheetCard}>
                <View style={styles.sheetHandle} />
                <Text style={[styles.pillTextSize, { fontWeight: "700", marginBottom: 8 }]}>Pick a date</Text>

                <View style={{ marginTop: 8 }}>
                  <DateTimePicker
                    mode="date"
                    display="inline"
                    value={iosPicker.date}
                    themeVariant="light"
                    style={{ alignSelf: "stretch", height: 330 }}
                    onChange={(_: DateTimePickerEvent, d?: Date) => d && setIosPicker((s) => ({ ...s, date: d }))}
                  />
                </View>

                <View style={{ height: 8 }} />
                <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 12 }}>
                  <Pressable onPress={() => setIosPicker((s) => ({ ...s, visible: false }))} style={styles.modalBtn}>
                    <Text style={styles.pillTextSize}>Cancel</Text>
                  </Pressable>
                  <Pressable
                    onPress={() => {
                      applyPickedDate(iosPicker.index, iosPicker.date);
                      setIosPicker((s) => ({ ...s, visible: false }));
                    }}
                    style={[styles.modalBtn, styles.modalBtnPrimary]}
                  >
                    <Text style={[styles.pillTextSize, { color: "white", fontWeight: "700" }]}>Set</Text>
                  </Pressable>
                </View>
              </View>
            </View>
          )}
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

/* ---------------- Nutrition editor ---------------- */

function EditableNutritionRow({
  label,
  unit,
  value,
  onChange,
  dvTotal,
  bold = false,
  indent = false,
  readOnly = false,
}: {
  label: string;
  unit: string;
  value?: number;
  onChange: (raw: string) => void;
  dvTotal?: number;
  bold?: boolean;
  indent?: boolean;
  readOnly?: boolean;
}) {
  const pct = (val?: number, total?: number) =>
    typeof val === "number" && isFinite(val) && total ? `${Math.round((val / total) * 100)}%` : "- %";
  const numStr = (val?: number) => (typeof val === "number" && isFinite(val) ? String(val) : "");
  return (
    <View style={[styles.nLine, indent && styles.nIndent]}>
      <Text style={[styles.nText, bold && styles.nBold]}>{label}</Text>
      <View style={styles.nRight}>
        {typeof dvTotal === "number" ? (
          <Text style={[styles.nPct, bold && styles.nBold]}>{pct(value, dvTotal)}</Text>
        ) : (
          <View style={{ width: 40 }} />
        )}
        <TextInput
          editable={!readOnly}
          value={numStr(value)}
          onChangeText={onChange}
          keyboardType="numeric"
          placeholder="-"
          placeholderTextColor="#7da898"
          style={[styles.nInputRight, readOnly && { backgroundColor: "#eef6f2" }]}
        />
        <Text style={styles.nAmt}> {unit}</Text>
      </View>
    </View>
  );
}

function EditableNutritionFacts({
  n,
  onChange,
  readOnly = false,
}: {
  n: NutriValues;
  onChange: (v: NutriValues) => void;
  readOnly?: boolean;
}) {
  const setField = (key: keyof NutriValues, raw: string) => {
    if (readOnly) return;
    const num = raw.trim() === "" ? undefined : Number(raw.replace(/[^0-9.]/g, ""));
    onChange({ ...n, [key]: Number.isFinite(num as number) ? (num as number) : undefined });
  };

  const numStr = (val?: number) => (typeof val === "number" && isFinite(val) ? String(val) : "");

  return (
    <View style={styles.nCard}>
      <Text style={styles.nTitle}>Nutrition Facts</Text>
      <View style={styles.nThick} />
      <Text style={styles.nSub}>Amount per serving</Text>
      <View style={styles.nThick} />

      {/* Calories */}
      <View style={styles.nCalRow}>
        <Text style={[styles.nText, styles.nBold]}>Calories</Text>
        <View style={styles.nRight}>
          <View style={{ width: 40 }} />
          <TextInput
            editable={!readOnly}
            value={numStr(n.calories_kcal)}
            onChangeText={(t) => setField("calories_kcal", t)}
            keyboardType="numeric"
            placeholder="-"
            placeholderTextColor="#7da898"
            style={[styles.nInputRight, readOnly && { backgroundColor: "#eef6f2" }]}
          />
          <Text style={[styles.nText, styles.nBold]}> kcal</Text>
        </View>
      </View>
      <View style={styles.nHair} />

      <Text style={[styles.nSub, { textAlign: "right" }]}>% Daily Value*</Text>
      <View style={styles.nHair} />

      <EditableNutritionRow label="Total Fat" unit="g" value={n.fat_g} onChange={(t) => setField("fat_g", t)} dvTotal={DV.fat_g} bold readOnly={readOnly} />
      <EditableNutritionRow label="Saturated Fat" unit="g" value={n.satfat_g} onChange={(t) => setField("satfat_g", t)} dvTotal={DV.satfat_g} indent readOnly={readOnly} />
      <EditableNutritionRow label="Trans Fat" unit="g" value={n.transfat_g} onChange={(t) => setField("transfat_g", t)} indent readOnly={readOnly} />
      <View style={styles.nHair} />

      <EditableNutritionRow label="Cholesterol" unit="mg" value={n.cholesterol_mg} onChange={(t) => setField("cholesterol_mg", t)} dvTotal={DV.cholesterol_mg} bold readOnly={readOnly} />
      <EditableNutritionRow label="Sodium" unit="mg" value={n.sodium_mg} onChange={(t) => setField("sodium_mg", t)} dvTotal={DV.sodium_mg} bold readOnly={readOnly} />
      <View style={styles.nHair} />

      <EditableNutritionRow label="Total Carbohydrate" unit="g" value={n.carbs_g} onChange={(t) => setField("carbs_g", t)} dvTotal={DV.carbs_g} bold readOnly={readOnly} />
      <EditableNutritionRow label="Dietary Fiber" unit="g" value={n.fiber_g} onChange={(t) => setField("fiber_g", t)} dvTotal={DV.fiber_g} indent readOnly={readOnly} />
      <EditableNutritionRow label="Total Sugars" unit="g" value={n.sugars_g} onChange={(t) => setField("sugars_g", t)} indent readOnly={readOnly} />
      <EditableNutritionRow label="Includes Added Sugars" unit="g" value={n.added_sugars_g} onChange={(t) => setField("added_sugars_g", t)} dvTotal={DV.added_sugars_g} indent readOnly={readOnly} />
      <View style={styles.nHair} />

      <EditableNutritionRow label="Protein" unit="g" value={n.protein_g} onChange={(t) => setField("protein_g", t)} dvTotal={DV.protein_g} bold readOnly={readOnly} />

      <View style={styles.nThick} />
      <Text style={styles.nFoot}>
        *% Daily Value tells you how much a nutrient in a serving of food contributes to a daily diet. 2,000 calories a
        day is used for general nutrition advice.
      </Text>
    </View>
  );
}

/* ---------------- small components ---------------- */

function DateField({
  label,
  value,
  onPress,
  disabled = false,
}: {
  label: string;
  value: ISODate | null | undefined;
  onPress: () => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.dateRow}>
      <Text style={styles.dateLabel}>{label}</Text>
      <Pressable onPress={!disabled ? onPress : undefined} style={[styles.dateBtn, disabled && { opacity: 0.8 }]} disabled={disabled}>
        <Text style={styles.dateText}>{fmtReadable(value)}</Text>
      </Pressable>
    </View>
  );
}

/* ---------------- styles ---------------- */

const ITEM_SCALE = 0.8;
const NF_SCALE = 0.8;
const isz = (n: number) => Math.round(n * ITEM_SCALE);
const ns = (n: number) => Math.round(n * NF_SCALE);

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f1fbf5" },

  modalBtn: {
  paddingVertical: 10,
  paddingHorizontal: 14,
  borderRadius: 12,
  backgroundColor: "#d7f3e6",
},


  modalBtnPrimary: { backgroundColor: "#2a8f78" },
  modalBtnDisabled: { opacity: 0.6 },
  modalBtnPrimaryText: { color: "#fff", fontWeight: "700", textAlign: "center" },
  modalBtnDestructive: { backgroundColor: "#c0392b" },
  modalBtnDestructiveText: { color: "#fff", fontWeight: "700", textAlign: "center" },
  modalTextInput: {
    borderWidth: 1,
    borderColor: "#c9e9da",
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: isz(13),
    color: "#0f4339",
    marginTop: 12,
  },
  modalActionsRow: { flexDirection: "row", justifyContent: "flex-end", gap: 12, marginTop: 20 },
  modalActionsStack: { flexDirection: "column", gap: 12, marginTop: 20 },
  modalBtnFullWidth: { alignSelf: "stretch" },
  modalItemDisabled: { opacity: 0.6 },
  modalBodyText: { fontSize: isz(13), color: "#2d594d", marginBottom: 12 },
  modalMenuButton: { justifyContent: "center", alignItems: "center", paddingVertical: 14 },
  modalMenuText: { textAlign: "center", width: "100%" },
  deleteModalContent: { alignSelf: "center", width: "92%", maxWidth: 420 },
  destinationItem: { marginBottom: 6 },
  addCategoryButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    width: 128,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: "#d7f3e6",
  },
  addCategoryButtonShort: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    width: 156,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: "#d7f3e6",
  },
  addCategoryButtonMid: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    width: 176,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: "#d7f3e6",
  },
  addCategoryButtonWide: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    width: 196,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: "#d7f3e6",
  },
  addCategoryIconButton: {
    paddingVertical: 2,
    paddingHorizontal: 2,
  },
  addCategoryInput: {
    flex: 1,
    fontSize: isz(13),
    color: "#2a8f78",
    paddingVertical: 0,
    paddingHorizontal: 6,
    minWidth: 0,
  },
  sheetTrashBtnDisabled: { opacity: 0.5 },

  headerGradient: {
    paddingTop: 50,
    paddingBottom: 20,
    paddingHorizontal: 20,
    borderBottomLeftRadius: 25,
    borderBottomRightRadius: 25,
  },
  title: {
    fontSize: 28,
    fontWeight: "700",
    color: "#fff",
    marginBottom: 10,
    textAlign: "center",
  },
  searchContainer: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "rgba(255, 255, 255, 0.2)",
    borderRadius: 25,
    paddingHorizontal: 10,
  },
  searchInput: { flex: 1, height: 40, fontSize: 16, color: "#fff" },

  categoryWrap: { marginTop: 10, marginHorizontal: 10, gap: 8 },
  categoryStaticContainer: { position: "relative" },
  categoryStaticScroll: { flexGrow: 0 },
  categoryStaticRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "nowrap",
    gap: 8,
    paddingRight: 36,
  },
  categoryDynamicScroll: { flexGrow: 0, marginTop: 4 },
  categoryRows: {
    flexDirection: "column",
    gap: 8,
    paddingRight: 4,
    alignItems: "flex-start",
  },
  categoryRow: {
    flexDirection: "row",
    flexWrap: "nowrap",
    gap: 8,
  },
  categoryToggle: {
    position: "absolute",
    right: 0,
    bottom: 0,
    padding: 6,
    borderRadius: 16,
    backgroundColor: "#bfe5d5",
  },
  categoryButton: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 20,
    backgroundColor: "#d7f3e6",
  },
  activeCategory: { backgroundColor: "#2a8f78" },
  categoryText: { color: "#0f4339" },
  activeCategoryText: { color: "#fff", fontWeight: "600" },

  whiteFrame: { flex: 1, backgroundColor: "#fff", margin: 20, borderRadius: 15, padding: 15 },

  /* Grid cards */
  gridCard: {
    flex: 1,
    backgroundColor: "#e8f6f0",
    borderRadius: 12,
    padding: 10,
    minHeight: 190,
  },
  gridCardSelected: {
    borderWidth: 2,
    borderColor: "#2a8f78",
    backgroundColor: "#dff5eb",
  },
  selectIcon: {
    position: "absolute",
    top: 8,
    right: 8,
    zIndex: 1,
  },
  gridImg: {
    width: "100%",
    height: 90,
    borderRadius: 10,
    backgroundColor: "#dff3ea",
    resizeMode: "contain",
    marginBottom: 8,
  },
  imgPlaceholder: { justifyContent: "center", alignItems: "center" },
  gridTitle: { fontSize: 14, fontWeight: "700", color: "#0f4339" },
  gridBrand: { fontSize: 12, color: "#4c6b61", marginTop: 2 },
  gridMeta: { fontSize: 12, color: "#2d594d" },

  /* FAB & bulk bar */
  fab: {
    position: "absolute",
    right: 25,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: "#2a8f78",
    justifyContent: "center",
    alignItems: "center",
    elevation: 5,
  },
  fabDisabled: { backgroundColor: "#7bbfa9" },
  permissionNote: {
    marginTop: 12,
    textAlign: "center",
    color: "#b45309",
    fontSize: 13,
    fontWeight: "600",
  },
  bulkBar: {
    position: "absolute",
    left: 16,
    right: 16,
    backgroundColor: "#0f4339",
    borderRadius: 18,
    paddingHorizontal: 16,
    paddingVertical: 12,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.2,
    shadowRadius: 8,
    elevation: 8,
  },
  bulkCount: { color: "#fff", fontSize: isz(14), fontWeight: "700" },
  bulkActions: { flexDirection: "row", gap: 12 },
  bulkAction: {
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingVertical: 8,
    alignItems: "center",
  },
  bulkActionMove: { backgroundColor: "#2a8f78" },
  bulkActionDelete: { backgroundColor: "#c0392b" },
  bulkActionText: { color: "#fff", fontWeight: "700", fontSize: isz(13) },
  bulkActionDisabled: { opacity: 0.6 },

  /* Generic modal */
  modalOverlay: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "center", alignItems: "center" },
  modalContent: { backgroundColor: "#fff", borderRadius: 10, padding: 20, width: "90%" },
  moveModalCard: { width: "85%" },
  modalTitle: { fontSize: 20, fontWeight: "bold", marginBottom: 12, textAlign: "center" },

  /* Unified sheet */
  sheetOverlay: { flex: 1, justifyContent: "flex-end" },
  backdrop: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.35)" },
  sheetCard: { backgroundColor: "#fff", borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, paddingBottom: 16 },
  sheetCardLarge: { height: "75%" },
  sheetHandle: { height: 4, width: 44, borderRadius: 2, backgroundColor: "#c9e9da", alignSelf: "center", marginBottom: 10 },

  /* Item card (shared) */
  itemCard: {
    marginHorizontal: 0,
    backgroundColor: "white",
    borderRadius: isz(16),
    padding: isz(16),
    position: "relative",
    overflow: "hidden",
    alignItems: "center",
    gap: isz(6),
    elevation: 1,
  },
  rowImg: {
    width: isz(96),
    height: isz(96),
    borderRadius: isz(12),
    backgroundColor: "#dff3ea",
    resizeMode: "cover",
    marginBottom: isz(6),
  },
 
    thumbPlaceholder: { justifyContent: "center", alignItems: "center", backgroundColor: "#dff3ea" },

  // Unified font size to match category pill
  pillTextSize: { fontSize: isz(13) },

  rowName: { fontWeight: "700", fontSize: isz(13), textAlign: "center", color: "#0f4339" },
  rowBrand: { color: "#4c6b61", fontSize: isz(13), textAlign: "center" },
  inputAsTitle: {
    borderWidth: 1,
    borderColor: "#c9e9da",
    borderRadius: 10,
    paddingVertical: isz(8),
    paddingHorizontal: isz(10),
    alignSelf: "stretch",
    textAlign: "center",
  },
  inputAsBrand: {
    borderWidth: 1,
    borderColor: "#c9e9da",
    borderRadius: 10,
    paddingVertical: isz(6),
    paddingHorizontal: isz(10),
    alignSelf: "stretch",
    textAlign: "center",
    marginTop: 4,
  },

  detailSection: { alignSelf: "stretch", marginTop: isz(10) },
  detailLabel: { fontSize: isz(13), fontWeight: "600", color: "#2d594d", marginBottom: isz(4) },
  detailValue: { fontSize: isz(13), color: "#0f4339" },
  detailHint: { fontSize: isz(13), color: "#7da898" },

  /* Quantity */
  qtyWrap: {
    marginTop: isz(6),
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#d7f3e6",
    borderRadius: isz(24),
    paddingHorizontal: isz(6),
    paddingVertical: isz(4),
    gap: isz(8),
    alignSelf: "center",
  },
  qtyBtn: {
    width: isz(32),
    height: isz(32),
    borderRadius: isz(16),
    backgroundColor: "white",
    justifyContent: "center",
    alignItems: "center",
    elevation: 1,
  },
  qtyBtnText: { fontSize: isz(18), fontWeight: "700", color: "#2a8f78" },
  qtyNum: { minWidth: isz(22), textAlign: "center", fontWeight: "700", fontSize: isz(13) },

  /* Category row */
  catRow: {
    marginTop: isz(8),
    alignSelf: "stretch",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  catLabel: { fontSize: isz(13), color: "#2d594d", fontWeight: "600" },
  catPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: isz(12),
    paddingVertical: isz(8),
    borderRadius: isz(20),
    backgroundColor: "#d7f3e6",
    maxWidth: "70%",
  },
  catPillText: { fontSize: isz(13), fontWeight: "700", color: "#0f4339" },

  /* Reminders */
  reminderWrap: { marginTop: isz(10), gap: isz(6), marginBottom: isz(6), alignSelf: "stretch" },
  remRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  remLabel: { fontSize: isz(13), color: "#2d594d", fontWeight: "600" },
  selectBtn: {
    paddingHorizontal: isz(12),
    paddingVertical: isz(8),
    borderRadius: isz(10),
    backgroundColor: "#d7f3e6",
    minWidth: isz(140),
    alignItems: "center",
  },
  selectBtnText: { fontSize: isz(13), fontWeight: "600", color: "#0f4339" },

  /* Expiry controls */
  expiryWrap: { marginTop: isz(10), alignSelf: "stretch" },
  sameRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginBottom: isz(6) },
  sameLabel: { fontSize: isz(13), color: "#4c6b61", fontWeight: "600" },
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: isz(8),
    marginBottom: isz(6),
  },
  dateLabel: { flexShrink: 1, fontSize: isz(13), color: "#2d594d", marginRight: isz(8) },
  dateBtn: {
    paddingHorizontal: isz(12),
    paddingVertical: isz(8),
    borderRadius: isz(10),
    backgroundColor: "#d7f3e6",
    minWidth: isz(140),
    maxWidth: "60%",
    alignItems: "center",
  },
  dateText: { fontSize: isz(13), fontWeight: "600", color: "#0f4339", textAlign: "center" },

  /* Nutrition facts (editor) */
  nCard: {
    marginTop: 8,
    borderColor: "#000",
    borderWidth: 2,
    padding: ns(10),
  },
  nTitle: { fontSize: ns(22), fontWeight: "800" },
  nThick: { height: Math.max(1, ns(6)), backgroundColor: "#000", marginVertical: ns(6) },
  nHair: { height: 1, backgroundColor: "#000", marginVertical: ns(4) },
  nSub: { fontSize: ns(12), color: "#000" },
  nCalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: ns(4),
  },
  nLine: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: ns(2),
  },
  nIndent: { paddingLeft: ns(14) },
  nText: { fontSize: isz(13), color: "#000" },
  nBold: { fontWeight: "700" },
  nAmt: { fontWeight: "400", fontSize: isz(13), color: "#000" },
  nPct: { fontSize: isz(13), color: "#000", minWidth: 40, textAlign: "right" },
  nFoot: { fontSize: ns(10), color: "#000", marginTop: ns(6) },
  nRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minWidth: 140,
    justifyContent: "flex-end",
  },
  nInputRight: {
    width: 72,
    paddingVertical: 4,
    paddingHorizontal: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#c9e9da",
    backgroundColor: "#fff",
    fontSize: isz(13),
    color: "#0f4339",
    textAlign: "right",
  },

  /* Inline sheets */
  sheetTitle: { fontSize: isz(13), fontWeight: "800", marginBottom: 8, color: "#0f4339" },
  sheetPermissionNote: { marginTop: 8, textAlign: "right", color: "#b45309", fontSize: isz(12), fontWeight: "600" },
  sheetItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#f1fbf5",
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    marginBottom: 6,
  },
  sheetItemSelected: { backgroundColor: "#c9e9da" },
  sheetItemText: { fontSize: isz(13), color: "#0f4339", fontWeight: "600" },
  sheetItemRight: { flexDirection: "row", alignItems: "center", gap: 12 },
  sheetTrashBtn: { padding: 6, borderRadius: 8 },
  sheetAddRow: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 12 },
  sheetAddInput: {
    flex: 1,
    borderRadius: 12,
    backgroundColor: "#e8f6f0",
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: isz(13),
    color: "#0f4339",
  },
  sheetAddBtn: { paddingHorizontal: 14, paddingVertical: 10, borderRadius: 12, backgroundColor: "#2a8f78" },
  sheetAddBtnText: { color: "#fff", fontWeight: "700" },

  /* Overlay containers */
  inlineOverlay: {
    position: "absolute",
    left: 0,
    right: 0,
    top: 0,
    bottom: 0,
    justifyContent: "flex-end",
  },
  inlineOverlayBg: { ...StyleSheet.absoluteFillObject, backgroundColor: "rgba(0,0,0,0.35)" },
});
