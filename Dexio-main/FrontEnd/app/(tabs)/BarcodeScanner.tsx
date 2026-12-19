import { FontAwesome } from "@expo/vector-icons";
import DateTimePicker, {
  DateTimePickerAndroid,
  DateTimePickerEvent,
} from "@react-native-community/datetimepicker";
import { Camera, CameraView } from "expo-camera";
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
  Image,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View
} from "react-native";
import { useFocusEffect } from "@react-navigation/native";
import { useRouter } from "expo-router";

import { apiBulkUploadInventory, apiCountByBarcode, apiFetchHouseholdSettings, apiGetMyHousehold, apiSuggestCategory, type ApiHouseholdSummary, type UploadItem } from "@/services/api";
//import { API_BASE } from "../../services/api";
//import { getSession } from "../../services/session";
import { getSession, updateSession } from "@/services/session";
import {
  CADENCE_OPTIONS,
  LEAD_DAY_OPTIONS,
  NO_REMINDER_OPTION,
  labelForCadence as getCadenceLabel,
  labelForLeadDays as getLeadDaysLabel,
  type ReminderCadence,
} from "@/lib/reminderOptions";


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

type Nutrition = {
  name?: string;
  brand?: string;
  image?: string | null;

  // basis and serving info
  serving_size_text?: string;
  servings_count?: number;
  hasServingData: boolean;

  per100g: NutriValues;
  perServing: NutriValues;
};

type ISODate = string; // "YYYY-MM-DD"

type ScannedRow = {
  barcode: string;
  name: string;
  brand?: string;
  image?: string | null;
  count: number;

  alreadyQty?: number; // how many the household already has (from server)

  // expiry tracking
  expiryDates: (ISODate | null)[];
  sameExpiryForAll: boolean;

  // Category (UI-only for now)
  category?: string | null;
  rememberCategory: boolean;

  // Reminder UI
  reminderLeadDays?: number | null; // supported: 28, 21, 14, 7, 3, 1, 0, or null
  reminderCadence?: ReminderCadence;
};

// Category label max chars
const MAX_CATEGORY_LEN = 25;
const UNCATEGORIZED_LABEL = "Uncategorized";

const sanitizeCategoryLabel = (raw: string) => raw.trim().slice(0, MAX_CATEGORY_LEN);
const isUncategorizedLabel = (value?: string | null) =>
  (value ?? "").trim().toLowerCase() === UNCATEGORIZED_LABEL.toLowerCase();

function dedupeCategories(list: string[]) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const entry of list) {
    const clean = sanitizeCategoryLabel(String(entry || ""));
    if (!clean) continue;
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


const truncate = (s?: string | null, max = MAX_CATEGORY_LEN) =>
  !s ? "" : s.length > max ? s.slice(0, max - 1) + "…" : s;

// Reminder options
type ReminderLeadChoice = { label: string; value: number | null };
type ReminderCadenceChoice = { label: string; value: ReminderCadence };

const REMIND_LEADS: ReminderLeadChoice[] = [
  ...LEAD_DAY_OPTIONS.map((option) => ({ label: option.label, value: option.value })),
  NO_REMINDER_OPTION,
];

const REMIND_CADENCE: ReminderCadenceChoice[] = CADENCE_OPTIONS;

const labelForLead = (days: number | null | undefined) => getLeadDaysLabel(days);
const labelForCadence = (c?: ReminderCadence) => getCadenceLabel(c);

/* ---------------- constants ---------------- */

export const DEFAULT_CATEGORIES = [
  "Uncategorized",
  "Beverages",
  "Bread & Bakery",
  "Canned & Jarred",
  "Dairy & Eggs",
  "Frozen Foods",
  "Grains & Pasta",
  "Legumes",
  "Meat & Poultry",
  "Oils, Fats & Vinegars",
  "Plant Proteins",
  "Produce",
  "Ready-to-Eat & Meal Kits",
  "Sauces, Condiments & Dips",
  "Snacks",
  "Spices & Seasonings",
  "Sweets & Baking",
  "Seafood",
];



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

/* ---------------- component ---------------- */

export default function BarcodeScanner() {
  const router = useRouter();
  const [categories, setCategories] = useState<string[]>(() => ensureProtectedCategories(DEFAULT_CATEGORIES));
  const [factsOpen, setFactsOpen] = useState(false);


  // cache category suggestions per barcode for this session
  const [catCache, setCatCache] = useState<Record<string, string | null>>({});

  const [hasPermission, setHasPermission] = useState<boolean | null>(null);
  // Scanner toggle + guards
  const [scanningEnabled, setScanningEnabled] = useState(false);
  const handlingScanRef = useRef(false); // re-entrancy guard
  const lastScanRef = useRef<{ code: string; t: number } | null>(null); // cooldown for dup spam

  const [barcode, setBarcode] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [nutrition, setNutrition] = useState<Nutrition | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [banner, setBanner] = useState<string | null>(null);
  const [items, setItems] = useState<Record<string, ScannedRow>>({});
  const [basis, setBasis] = useState<"100g" | "serving">("100g");
  const [uploading, setUploading] = useState(false);
  const [productsByCode, setProductsByCode] = useState<Record<string, Nutrition>>({});
  const [sessionInfo, setSessionInfo] = useState<{ householdId: string; userId: string; email?: string | null } | null>(null);
  const [memberPermissions, setMemberPermissions] = useState<{ canScan: boolean; canEdit: boolean; canAddManual: boolean } | null>(null);
  const memberPermissionsRef = useRef<typeof memberPermissions>(null);
  const sessionInfoRef = useRef<typeof sessionInfo>(null);
  const denyAlertRef = useRef(false);
  const [userDefaults, setUserDefaults] = useState<{ leadDays: number; cadence: ReminderCadence }>({
    leadDays: 3,
    cadence: "once",
  });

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
          const defaults = sess.preferences?.reminderDefaults;
          if (defaults && typeof defaults.leadDays === "number" && defaults.cadence) {
            setUserDefaults((prev) => {
              if (prev.leadDays === defaults.leadDays && prev.cadence === defaults.cadence) {
                return prev;
              }
              return {
                leadDays: defaults.leadDays,
                cadence: defaults.cadence as ReminderCadence,
              };
            });
          }
        } catch {
          if (active) setSessionInfo(null);
        }
      })();
      return () => {
        active = false;
      };
    }, [])
  );

useEffect(() => {
  if (!sessionInfo?.householdId) return;
  (async () => {
    try {
      const res = await apiFetchHouseholdSettings(sessionInfo.householdId);
      if (res.ok && res.data.categories?.length) {
        setCategories(ensureProtectedCategories(res.data.categories));
      }
    } catch {
      // ignore; keep defaults
    }
  })();
}, [sessionInfo?.householdId]);

useEffect(() => {
  setItems({});
  setProductsByCode({});
}, [sessionInfo?.householdId]);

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
        setItems({});
        setProductsByCode({});
      } else if (!nextHouseholdId && prevHouseholdId) {
        await updateSession({ householdId: "" });
        if (prevInfo) {
          setSessionInfo({ ...prevInfo, householdId: "" });
        } else {
          setSessionInfo(null);
        }
        setItems({});
        setProductsByCode({});
      }
      const perms = derivePermissions(summary);
      if (perms) {
        setMemberPermissions(perms);
        return perms;
      }
      setMemberPermissions(null);
      return memberPermissionsRef.current ?? null;
    } catch (err) {
      console.warn("scanner: failed to refresh permissions", err);
      return memberPermissionsRef.current ?? null;
    }
  }, [derivePermissions]);
  useFocusEffect(
    useCallback(() => {
      denyAlertRef.current = false;
      let active = true;
      (async () => {
        const perms = await ensureLatestPermissions();
        if (!active) return;
        if (perms && !perms.canScan && !denyAlertRef.current) {
          denyAlertRef.current = true;
          Alert.alert(
            "Permission required",
            "You do not have permission to scan and add items to the inventory.",
            [
              {
                text: "Close",
                onPress: () => {
                  router.replace("/(tabs)/Inventory");
                },
              },
            ],
            { cancelable: false }
          );
        }
      })();
      return () => {
        active = false;
      };
    }, [ensureLatestPermissions, router])
  );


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

const uploadAll = useCallback(async () => {
  const perms = await ensureLatestPermissions();
  if (!perms?.canScan) {
    Alert.alert("Permission required", "Ask your household creator for access.");
    return;
  }
  if (uploading) return;
  const list = Object.values(items);
  if (list.length === 0) return;

  setError(null);
  setUploading(true);
  try {
    const householdId =
      sessionInfo?.householdId ||
      (await getSession().catch(() => ({ householdId: "" } as any))).householdId;
    if (!householdId) {
      throw new Error("Missing household context");
    }

    const itemsPayload: UploadItem[] = list.map((row): UploadItem => {
      const cachedProduct = toProductDTO(productsByCode[row.barcode]);
      const fallbackName = row.name?.trim() || "Unknown product";
      const product: UploadItem["product"] = cachedProduct
        ? {
            ...cachedProduct,
            name: cachedProduct.name?.trim() || fallbackName,
            brand: cachedProduct.brand ?? row.brand ?? undefined,
            image:
              cachedProduct.image !== undefined
                ? cachedProduct.image
                : row.image ?? null,
          }
        : {
            name: fallbackName,
            brand: row.brand ?? undefined,
            image: row.image ?? null,
            hasServingData: false,
            per100g: {},
            perServing: {},
            source: "manual",
          };

      return {
        barcode: row.barcode,
        product,
        item: {
          quantity: row.count,
          expiryDates: row.expiryDates,
          category: row.category ?? null,
          rememberCategory: row.rememberCategory,
          reminderLeadDays: row.reminderLeadDays ?? null,
          reminderCadence: row.reminderCadence ?? "once",
          addedVia: "scanner",
        },
      };
    });

    const res = await apiBulkUploadInventory({
      householdId,
      items: itemsPayload,
      categoriesOverride: categories, // <- persist MRU list server-side
    });

    if (!res.ok) throw new Error(res.error);

    // keep session cache aligned with what we just persisted
setCatCache((prev) => {
  const next = { ...prev };
  for (const r of list) {
    if (r.rememberCategory && r.category) {
      next[r.barcode] = r.category;
    }
  }
  return next;
});


    showBanner(`Uploaded ${res.data.upserted} item(s)`);
    setItems({});
    setProductsByCode({});
  } catch (e: any) {
    setError(e?.message || "Upload failed");
  } finally {
    setUploading(false);
  }
}, [uploading, items, productsByCode, categories, ensureLatestPermissions, sessionInfo?.householdId]);




  // Category bottom sheet state
  const [catSheet, setCatSheet] = useState<{
    visible: boolean;
    code: string;
    search: string;
    newName: string;
  }>({ visible: false, code: "", search: "", newName: "" });

  // Reminder sheet state
  const [remSheet, setRemSheet] = useState<{
    visible: boolean;
    code: string;
    mode: "lead" | "cadence";
  }>({ visible: false, code: "", mode: "lead" });

  // iOS picker modal state
  const [iosPicker, setIosPicker] = useState<{
    visible: boolean;
    code: string;
    index: number;
    date: Date;
  }>({ visible: false, code: "", index: 0, date: new Date() });

  useEffect(() => {
    Camera.requestCameraPermissionsAsync().then(({ status }) =>
      setHasPermission(status === "granted")
    );
  }, []);

  const showBanner = (msg: string) => {
    setBanner(msg);
    setTimeout(() => setBanner(null), 2000);
  };

  const listRef = useRef<FlatList<ScannedRow>>(null);

const DUP_COOLDOWN_MS = 1500; // ignore same-code re-fires within this window

const handleBarcodeScanned = async ({ data }: { type: string; data: string }) => {
  if (!scanningEnabled) return;              // safety
  if (handlingScanRef.current) return;       // prevent re-entrancy bursts
  handlingScanRef.current = true;

  const code = (data ?? "").trim();
  const now = Date.now();

  // Ignore rapid re-fires of the exact same code
  if (lastScanRef.current?.code === code && now - lastScanRef.current.t < DUP_COOLDOWN_MS) {
    handlingScanRef.current = false;
    return;
  }

  setBarcode(code);
  setError(null);

  // ⛔️ Already scanned in this session? don't clear the card; just notify.
  if (items[code]) {
    showBanner("Already scanned");
    // optional: ensure the right card is shown if you had scanned something else just before
    setNutrition(productsByCode[code] ?? nutrition);
    lastScanRef.current = { code, t: now };
    handlingScanRef.current = false;
    return;
  }

  // ✅ New lookup: now it's safe to clear and fetch
  setNutrition(null);
  setLoading(true);

  try {
    // kick off in parallel
    const sessionPromise = getSession();
    const offPromise = fetchOFF(code);

    const { householdId } = await sessionPromise;

    // kick off count in parallel with OFF + category suggest
    const countPromise = apiCountByBarcode(householdId, code);

    // category suggest (with cache)
    let mappedCategory: string | null | undefined = catCache[code];
    if (mappedCategory === undefined) {
      const s = await apiSuggestCategory(householdId, code);
      mappedCategory = s.ok ? (s.data.category ?? null) : null;
      setCatCache(prev => ({ ...prev, [code]: mappedCategory! }));
    }

    // only auto-apply if it's in current list
    let autoCategory: string | null = null;
    if (mappedCategory) {
      const needle = mappedCategory.trim().toLowerCase();
      const match = categories.find(c => c.toLowerCase() === needle);
      if (match) {
        autoCategory = match;
        // bump MRU
        setCategories(prev => {
          const without = prev.filter(c => c.toLowerCase() !== needle);
          return ensureProtectedCategories([match, ...without]);
        });
      }
    }

    const [info, countRes] = await Promise.all([offPromise, countPromise]);
    const alreadyQty = countRes.ok ? countRes.data.quantity : 0;

    if (alreadyQty > 0) {
      showBanner(`${alreadyQty} ${alreadyQty === 1 ? "is" : "are"} already in your inventory`);
    }

    setProductsByCode(prev => ({ ...prev, [code]: info }));
    setNutrition(info);
    setBasis(info.hasServingData ? "serving" : "100g");
    setFactsOpen(false); // collapse on brand-new scan

    setItems(prev => ({
      [code]: {
        barcode: code,
        name: info.name || "Unknown product",
        brand: info.brand || "",
        image: info.image || null,
        count: 1,
        expiryDates: [null],
        sameExpiryForAll: true,
        category: autoCategory,
        rememberCategory: true,
        reminderLeadDays: userDefaults.leadDays,
        reminderCadence: userDefaults.cadence,
        alreadyQty,
      },
      ...prev, // new first
    }));

    requestAnimationFrame(() =>
      listRef.current?.scrollToOffset({ offset: 0, animated: true })
    );

    lastScanRef.current = { code, t: Date.now() };
  } catch (e: any) {
    setError(e?.message || "Lookup failed");
  } finally {
    setLoading(false);
    handlingScanRef.current = false;
  }
};




  /* ---------- quantity + expiry helpers ---------- */

  const ensureArrayLen = (
    arr: (ISODate | null)[],
    len: number,
    fillWith: ISODate | null = null
  ) => {
    const out = arr.slice(0, len);
    while (out.length < len) out.push(fillWith);
    return out;
  };

  const incCount = (code: string) => {
    setItems((prev) => {
      const row = prev[code];
      if (!row) return prev;
      const nextCount = row.count + 1;

      let nextDates: (ISODate | null)[];
      if (row.sameExpiryForAll) {
        const seed = row.expiryDates[0] ?? null;
        nextDates = ensureArrayLen([], nextCount, seed);
      } else {
        nextDates = [...row.expiryDates, null];
      }

      return {
        ...prev,
        [code]: { ...row, count: nextCount, expiryDates: nextDates },
      };
    });
  };

  const decCount = (code: string) => {
    setItems((prev) => {
      const row = prev[code];
      if (!row) return prev;
      const nextCount = Math.max(1, row.count - 1);
      const nextDates = row.expiryDates.slice(0, nextCount);
      return {
        ...prev,
        [code]: { ...row, count: nextCount, expiryDates: nextDates },
      };
    });
  };

  const removeItem = (code: string) => {
  setItems((prev) => {
    const next = { ...prev };
    delete next[code];
    return next;
  });
  setProductsByCode((prev) => {
    const next = { ...prev };
    delete next[code];
    return next;
  });
};

  const setSameForAll = (code: string, same: boolean) => {
    setItems((prev) => {
      const row = prev[code];
      if (!row) return prev;

      let nextDates = row.expiryDates.slice();
      if (same) {
        const known = row.expiryDates.filter(Boolean) as ISODate[];
        const seed =
          known.length > 0 ? known.reduce((a, b) => (a < b ? a : b)) : null;
        nextDates = ensureArrayLen([], row.count, seed);
      } else {
        nextDates = ensureArrayLen(row.expiryDates, row.count, null);
      }
      return {
        ...prev,
        [code]: { ...row, sameExpiryForAll: same, expiryDates: nextDates },
      };
    });
  };

  const applyPickedDate = (code: string, idx: number, date: Date) => {
    const iso = fmtISODate(date);
    setItems((prev) => {
      const row = prev[code];
      if (!row) return prev;

      let nextDates = row.expiryDates.slice();
      if (row.sameExpiryForAll) {
        nextDates = ensureArrayLen([], row.count, iso);
      } else {
        nextDates[idx] = iso;
      }
      return { ...prev, [code]: { ...row, expiryDates: nextDates } };
    });
  };

  const openDatePicker = (
    code: string,
    index: number,
    current?: string | null
  ) => {
    const initial = current ? parseISODate(current) : new Date();
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        mode: "date",
        value: initial,
        onChange: (e: DateTimePickerEvent, d?: Date) => {
          if (e.type !== "dismissed" && d) applyPickedDate(code, index, d);
        },
      });
    } else {
      setIosPicker({ visible: true, code, index, date: initial });
    }
  };

  /* ---------- category helpers (UI only) ---------- */

  const openCategorySheet = (code: string) => {
    setCatSheet({ visible: true, code, search: "", newName: "" });
  };
  const closeCategorySheet = () =>
    setCatSheet((s) => ({ ...s, visible: false, search: "", newName: "" }));

  const selectCategory = (name: string) => {
    const code = catSheet.code;
    if (!code) return;

    // assign to this item
    setItems((prev) => {
      const row = prev[code];
      if (!row) return prev;
      return { ...prev, [code]: { ...row, category: name } };
    });

    // MRU: selected first (case-insensitive dedupe)
    setCategories((prev) => {
      const needle = name.toLowerCase();
      const without = prev.filter((c) => c.toLowerCase() !== needle);
      return ensureProtectedCategories([name, ...without]);
    });

    // ✅ keep in-session suggestion cache in sync so re-scans auto-apply
    const row = items[code]; // current sheet row
    if (row?.rememberCategory) {
    setCatCache((prev) => ({ ...prev, [code]: name }));
    }

    closeCategorySheet();
  };

  const toggleRemember = (value: boolean) => {
  const code = catSheet.code;

  setItems((prev) => {
    const row = prev[code];
    if (!row) return prev;
    return { ...prev, [code]: { ...row, rememberCategory: value } };
  });

  const row = items[code];
  if (value && row?.category) {
    setCatCache((prev) => ({ ...prev, [code]: row.category! }));
  } else if (!value) {
    setCatCache((prev) => {
      const next = { ...prev };
      delete next[code];
      return next;
    });
  }
};


  const addCategory = () => {
    const sanitized = sanitizeCategoryLabel(catSheet.newName);
    if (!sanitized || isUncategorizedLabel(sanitized)) {
      setCatSheet((s) => ({ ...s, newName: "" }));
      return;
    }

    setCategories((prev) => ensureProtectedCategories([sanitized, ...prev]));
    setCatSheet((s) => ({ ...s, newName: "" }));
  };

  // Remove a category everywhere and clear it from any items using it
  const removeCategory = (name: string) => {
    if (isUncategorizedLabel(name)) return;
    const needle = name.toLowerCase();

    setCategories((prev) => ensureProtectedCategories(prev.filter((c) => c.toLowerCase() !== needle)));

    setItems((prev) => {
      const next = { ...prev };
      for (const code of Object.keys(next)) {
        const row = next[code];
        if ((row.category ?? "").toLowerCase() === needle) {
          next[code] = { ...row, category: null };
        }
      }
      return next;
    });
  };

  const filteredCategories = useMemo(() => {
    const q = catSheet.search.trim().toLowerCase();
    if (!q) return categories; // keep MRU order
    return categories.filter((c) => c.toLowerCase().includes(q));
  }, [categories, catSheet.search]);

  /* ---------- reminder helpers (UI only) ---------- */

  const openReminderSheet = (code: string, mode: "lead" | "cadence") => {
    setItems((prev) => {
      const row = prev[code];
      if (!row) return prev;
      if (mode === "lead" && row.reminderLeadDays == null) {
        return {
          ...prev,
          [code]: {
            ...row,
            reminderLeadDays: userDefaults.leadDays,
            reminderCadence: row.reminderCadence ?? userDefaults.cadence,
          },
        };
      }
      if (mode === "cadence" && !row.reminderCadence) {
        return {
          ...prev,
          [code]: { ...row, reminderCadence: userDefaults.cadence },
        };
      }
      return prev;
    });
    setRemSheet({ visible: true, code, mode });
  };

  const applyReminderChoice = (code: string, choice: number | null | ReminderCadence, mode: "lead" | "cadence") => {
    setItems((prev) => {
      const row = prev[code];
      if (!row) return prev;
      const next = { ...row };
      if (mode === "lead") {
        const previousLead = row.reminderLeadDays ?? null;
        next.reminderLeadDays = choice as number | null;
        if (previousLead === null && next.reminderLeadDays !== null) {
          next.reminderCadence = userDefaults.cadence;
        }
      } else {
        next.reminderCadence = choice as ReminderCadence;
      }
      return { ...prev, [code]: next };
    });
  };

  const listData = useMemo(() => Object.values(items), [items]);

  if (hasPermission === null) return <Text>Requesting camera permission…</Text>;
  if (hasPermission === false) return <Text>No access to camera</Text>;

  const sheetRow = catSheet.visible ? items[catSheet.code] : undefined;

  return (
    <View style={styles.container}>
      {/* TOP 18.75%: camera */}
      <View style={styles.cameraSection}>
        <CameraView
  style={styles.camera}
  onBarcodeScanned={scanningEnabled ? handleBarcodeScanned : undefined}
  barcodeScannerSettings={{ barcodeTypes: ["ean13", "ean8", "upc_a", "upc_e"] }}
/>

      </View>

      {/* BOTTOM: list & details */}
      <FlatList
        ref={listRef}
        style={styles.list}
        data={listData}
        keyExtractor={(it) => it.barcode}
        ListHeaderComponent={
          <View style={styles.headerWrap}>
            {barcode && <Text style={styles.barcodeText}>Barcode: {barcode}</Text>}

            {/* Scanner toggle + status */}
<View style={{ marginTop: 12, flexDirection: "row", alignItems: "center", gap: 12 }}>
  <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
    <Text style={{ fontWeight: "700" }}>Scanner</Text>
    <Switch value={scanningEnabled} onValueChange={setScanningEnabled} />
  </View>
  <View
    style={[
      styles.scanStatusPill,
      scanningEnabled ? styles.scanStatusOn : styles.scanStatusOff,
    ]}
  >
    <Text style={styles.scanStatusText}>
      {scanningEnabled ? "Scanning" : "Scanner off"}
    </Text>
  </View>
</View>


            {!!banner && (
              <View style={styles.banner}>
                <Text style={styles.bannerText}>{banner}</Text>
              </View>
            )}

            {loading && (
              <View style={styles.card}>
                <ActivityIndicator />
                <Text style={{ marginTop: 8 }}>Looking up nutrition…</Text>
              </View>
            )}

            {error && (
              <View style={styles.card}>
                <Text style={styles.errorText}>{error}</Text>
              </View>
            )}

            {nutrition && (
  <View style={styles.card}>
    {/* product header */}
    <View style={styles.productHeader}>
      {nutrition.image ? (
        <Image source={{ uri: nutrition.image }} style={styles.thumb} />
      ) : (
        <View style={[styles.thumb, styles.thumbPlaceholder]}>
          <FontAwesome name="picture-o" size={18} color="#999" />
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={styles.title}>
          {nutrition.name || "Unknown Product"}
        </Text>
        {!!nutrition.brand && (
          <Text style={styles.subtle}>{nutrition.brand}</Text>
        )}
      </View>
    </View>

    {/* basis toggle */}
    <View style={styles.toggleRow}>
      <Pressable
        onPress={() => setBasis("100g")}
        style={[
          styles.toggleBtn,
          { flex: 0, minWidth: 110 },
          basis === "100g" && styles.toggleBtnActive,
        ]}
        accessibilityRole="button"
        accessibilityState={{ selected: basis === "100g" }}
      >
        <Text
          style={[
            styles.toggleText,
            basis === "100g" && styles.toggleTextActive,
          ]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          Per 100g
        </Text>
      </Pressable>

      <Pressable
        onPress={() => nutrition.hasServingData && setBasis("serving")}
        disabled={!nutrition.hasServingData}
        style={[
          styles.toggleBtn,
          { flex: 1, minWidth: 0 },
          basis === "serving" && styles.toggleBtnActive,
          !nutrition.hasServingData && styles.toggleBtnDisabled,
        ]}
        accessibilityRole="button"
        accessibilityState={{
          disabled: !nutrition.hasServingData,
          selected: basis === "serving",
        }}
      >
        <Text
          style={[
            styles.toggleText,
            basis === "serving" && styles.toggleTextActive,
            !nutrition.hasServingData && styles.toggleTextDisabled,
          ]}
          numberOfLines={1}
          ellipsizeMode="tail"
        >
          {nutrition.hasServingData
            ? "Per serving"
            : "Per serving unavailable"}
        </Text>
      </Pressable>
    </View>

    {/* collapsible header */}
  <Pressable
  onPress={() => setFactsOpen(v => !v)}
  style={styles.collapseHeader}
  accessibilityRole="button"
  accessibilityLabel="Toggle nutrition facts"
  accessibilityState={{ expanded: factsOpen }}
>
  <Text style={styles.collapseTitle}>
    {factsOpen ? "Hide nutrition facts" : "Show nutrition facts"}
  </Text>
  <FontAwesome
    name={factsOpen ? "chevron-up" : "chevron-down"}
    size={14}
    color="#111"
  />
</Pressable>


    {/* label (only when open) */}
    {factsOpen && (
      <>
        <NutritionFacts
          n={basis === "100g" ? nutrition.per100g : nutrition.perServing}
          basisText={basis === "100g" ? "per 100g" : "per serving"}
          servingSizeText={basis === "serving" ? nutrition.serving_size_text : undefined}
        />

        {!!nutrition.servings_count && (
          <Text style={{ marginTop: 6, color: "#444" }}>
            Servings per container: {Math.round(nutrition.servings_count)}
          </Text>
        )}
      </>
    )}
  </View>
)}




            <View style={{ height: 18 }} />
            <Text style={styles.listTitle}>Scanned Items</Text>
            <Pressable
  onPress={uploadAll}
  disabled={uploading || listData.length === 0}
  style={[
    styles.uploadBtn,
    (uploading || listData.length === 0) && styles.uploadBtnDisabled,
  ]}
  accessibilityRole="button"
>
  {uploading ? (
    <ActivityIndicator color="#fff" />
  ) : (
    <Text style={styles.uploadBtnText}>
      Upload {listData.length || ""} {listData.length === 1 ? "item" : "items"}
    </Text>
  )}
</Pressable>

          </View>
        }
        renderItem={({ item }) => (
          <View style={styles.itemCard}>
            {/* fixed trash in top-right */}
            <Pressable
              onPress={() => removeItem(item.barcode)}
              style={styles.trashFixed}
              hitSlop={12}
              android_ripple={{ color: "#ddd", borderless: true }}
            >
              <FontAwesome name="trash" size={20} color="#fff" />
            </Pressable>

            {/* top image */}
            {item.image ? (
              <Image source={{ uri: item.image }} style={styles.rowImg} />
            ) : (
              <View style={[styles.rowImg, styles.thumbPlaceholder]}>
                <FontAwesome name="cube" size={20} color="#999" />
              </View>
            )}

            {typeof item.alreadyQty === "number" && item.alreadyQty > 0 && (
  <View style={styles.inStockPill}>
    <Text style={styles.inStockPillText}>
      {item.alreadyQty} {item.alreadyQty === 1 } Already in your inventory!
    </Text>
  </View>
)}


            {/* name + brand */}
            <Text style={styles.rowName} numberOfLines={2}>
              {item.name}
            </Text>
            {!!item.brand && (
              <Text style={styles.rowBrand} numberOfLines={1}>
                {item.brand}
              </Text>
            )}

            {/* quantity stepper */}
            <View style={styles.qtyWrap}>
              <Pressable onPress={() => decCount(item.barcode)} style={styles.qtyBtn}>
                <Text style={styles.qtyBtnText}>−</Text>
              </Pressable>
              <Text style={styles.qtyNum}>{item.count}</Text>
              <Pressable onPress={() => incCount(item.barcode)} style={styles.qtyBtn}>
                <Text style={styles.qtyBtnText}>+</Text>
              </Pressable>
            </View>

            {/* Category */}
            <View style={styles.catRow}>
              <Text style={styles.catLabel}>Category</Text>
              <Pressable onPress={() => openCategorySheet(item.barcode)} style={styles.catPill}>
                <Text
                  style={styles.catPillText}
                  numberOfLines={1}
                  ellipsizeMode="tail"
                >
                  {item.category ? truncate(item.category) : "Select category"}
                </Text>
                <FontAwesome name="chevron-down" size={12} color="#111" />
              </Pressable>
            </View>

            {/* expiry controls */}
            <View style={styles.expiryWrap}>
              <View style={styles.sameRow}>
                <Text style={styles.sameLabel}>Same expiry date</Text>
                <Switch
                  value={item.sameExpiryForAll}
                  onValueChange={(v) => setSameForAll(item.barcode, v)}
                />
              </View>

              {/* Reminders (NEW) */}
              <View style={styles.reminderWrap}>
                <View style={styles.remRow}>
                  <Text style={styles.remLabel}>Remind me</Text>
                  <Pressable
                    onPress={() => openReminderSheet(item.barcode, "lead")}
                    style={styles.selectBtn}
                    android_ripple={{ color: "#e5e7eb" }}
                  >
                    <Text style={styles.selectBtnText}>
                      {labelForLead(item.reminderLeadDays)}
                    </Text>
                  </Pressable>
                </View>

                <View style={styles.remRow}>
                  <Text style={styles.remLabel}>How often</Text>
                  <Pressable
                    onPress={() => openReminderSheet(item.barcode, "cadence")}
                    style={styles.selectBtn}
                    android_ripple={{ color: "#e5e7eb" }}
                  >
                    <Text style={styles.selectBtnText}>
                      {labelForCadence(item.reminderCadence)}
                    </Text>
                  </Pressable>
                </View>
              </View>

              {item.sameExpiryForAll ? (
                <DateField
                  label="Expiring date"
                  value={item.expiryDates[0]}
                  onPress={() =>
                    openDatePicker(item.barcode, 0, item.expiryDates[0])
                  }
                />
              ) : (
                Array.from({ length: item.count }).map((_, i) => (
                  <DateField
                    key={`${item.barcode}-${i}`}
                    label={`Item ${i + 1} — Expiring date`}
                    value={item.expiryDates[i]}
                    onPress={() =>
                      openDatePicker(item.barcode, i, item.expiryDates[i])
                    }
                  />
                ))
              )}
            </View>
          </View>
        )}
        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
        contentContainerStyle={{ padding: 16, paddingBottom: 140 }}
      />

      {/* iOS picker modal */}
      <Modal transparent visible={iosPicker.visible} animationType="fade">
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={{ fontWeight: "700", marginBottom: 8 }}>Pick a date</Text>

            <View style={{ marginTop: 8 }}>
              <DateTimePicker
                mode="date"
                display={Platform.OS === "ios" ? "inline" : "default"}
                value={iosPicker.date}
                themeVariant="light"
                style={{ alignSelf: "stretch", height: 330 }}
                onChange={(_: DateTimePickerEvent, d?: Date) => {
                  if (d) setIosPicker((s) => ({ ...s, date: d }));
                }}
              />
            </View>

            <View style={{ height: 8 }} />
            <View style={{ flexDirection: "row", justifyContent: "flex-end", gap: 12 }}>
              <Pressable
                onPress={() => setIosPicker((s) => ({ ...s, visible: false }))}
                style={styles.modalBtn}
              >
                <Text>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  applyPickedDate(iosPicker.code, iosPicker.index, iosPicker.date);
                  setIosPicker((s) => ({ ...s, visible: false }));
                }}
                style={[styles.modalBtn, styles.modalBtnPrimary]}
              >
                <Text style={{ color: "white", fontWeight: "700" }}>Set</Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>

      {/* Category bottom sheet */}
      <Modal
        transparent
        visible={catSheet.visible}
        animationType="fade"
        onRequestClose={closeCategorySheet}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === "ios" ? "padding" : "height"}
          keyboardVerticalOffset={24}
          style={{ flex: 1 }}
        >
          <Pressable style={styles.sheetOverlay} onPress={closeCategorySheet}>
            <Pressable style={styles.sheetCard} onPress={(e) => e.stopPropagation()}>
              <View style={styles.sheetHandle} />
              <Text style={styles.sheetTitle}>Select a category</Text>

              {/* Search */}
              <TextInput
                value={catSheet.search}
                onChangeText={(v) => setCatSheet((s) => ({ ...s, search: v }))}
                placeholder="Search categories"
                placeholderTextColor="#9CA3AF"
                style={styles.sheetSearch}
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
              />

              {/* Remember toggle */}
              {sheetRow ? (
                <View style={styles.sheetRememberRow}>
                  <Text style={styles.sheetRememberLabel}>Remember for this barcode</Text>
                  <Switch
                    value={sheetRow.rememberCategory}
                    onValueChange={toggleRemember}
                  />
                </View>
              ) : null}

              {/* List */}
              <FlatList
                data={filteredCategories}
                keyExtractor={(c) => c}
                keyboardShouldPersistTaps="handled"
                style={{ maxHeight: 260 }}
                ItemSeparatorComponent={() => <View style={{ height: 6 }} />}
                renderItem={({ item }) => {
                  const selected = sheetRow?.category === item;
                  const isProtected = isUncategorizedLabel(item);
                  const trashColor = isProtected ? "#94a3a5" : "#b91c1c";
                  return (
                    <Pressable
                      onPress={() => selectCategory(item)}
                      style={[styles.sheetItem, selected && styles.sheetItemSelected]}
                    >
                      <Text style={styles.sheetItemText} numberOfLines={1}>
                        {item}
                      </Text>

                      <View style={styles.sheetItemRight}>
                        {selected ? (
                          <FontAwesome name="check" size={14} color="#111" />
                        ) : null}
                        <Pressable
                          onPress={() => {
                            if (!isProtected) removeCategory(item);
                          }}
                          style={[styles.sheetTrashBtn, isProtected && styles.sheetTrashBtnDisabled]}
                          hitSlop={8}
                          android_ripple={{ color: "#eee", borderless: true }}
                          disabled={isProtected}
                        >
                          <FontAwesome name="trash" size={14} color={trashColor} />
                        </Pressable>
                      </View>
                    </Pressable>
                  );
                }}
              />

              {/* Add new category */}
              <View style={styles.sheetAddRow}>
                <TextInput
                  value={catSheet.newName}
                  onChangeText={(v) =>
                    setCatSheet((s) => ({ ...s, newName: v.slice(0, MAX_CATEGORY_LEN) }))
                  }
                  placeholder="New category name"
                  placeholderTextColor="#9CA3AF"
                  style={styles.sheetAddInput}
                  maxLength={MAX_CATEGORY_LEN}
                  returnKeyType="done"
                  onSubmitEditing={addCategory}
                />
                <Pressable onPress={addCategory} style={styles.sheetAddBtn}>
                  <Text style={styles.sheetAddBtnText}>Add</Text>
                </Pressable>
              </View>
            </Pressable>
          </Pressable>
        </KeyboardAvoidingView>
      </Modal>

      {/* Reminder picker sheet */}
      <Modal
        transparent
        visible={remSheet.visible}
        animationType="slide"
        onRequestClose={() => setRemSheet((s) => ({ ...s, visible: false }))}
      >
        <View style={styles.sheetOverlay}>
          <View style={styles.sheetCard}>
            <View style={styles.sheetHandle} />
            <Text style={styles.sheetTitle}>
              {remSheet.mode === "lead" ? "Remind me" : "How often"}
            </Text>

            {remSheet.mode === "lead"
              ? REMIND_LEADS.map((opt) => (
                  <Pressable
                    key={String(opt.value)}
                    style={styles.sheetItem}
                    onPress={() => {
                      applyReminderChoice(remSheet.code, opt.value, "lead");
                      setRemSheet((s) => ({ ...s, visible: false }));
                    }}
                  >
                    <Text style={styles.sheetItemText}>{opt.label}</Text>
                  </Pressable>
                ))
              : REMIND_CADENCE.map((opt) => (
                  <Pressable
                    key={opt.value}
                    style={styles.sheetItem}
                    onPress={() => {
                      applyReminderChoice(remSheet.code, opt.value, "cadence");
                      setRemSheet((s) => ({ ...s, visible: false }));
                    }}
                  >
                    <Text style={styles.sheetItemText}>{opt.label}</Text>
                  </Pressable>
                ))}

            <Pressable
              style={[styles.sheetItem, { marginTop: 6 }]}
              onPress={() => setRemSheet((s) => ({ ...s, visible: false }))}
            >
              <Text style={[styles.sheetItemText, { color: "#2563EB", fontWeight: "700" }]}>
                Cancel
              </Text>
            </Pressable>
          </View>
        </View>
      </Modal>
    </View>
  );
}

/* ---------------- small components ---------------- */

function DateField({
  label,
  value,
  onPress,
}: {
  label: string;
  value: ISODate | null | undefined;
  onPress: () => void;
}) {
  return (
    <View style={styles.dateRow}>
      <Text style={styles.dateLabel}>{label}</Text>
      <Pressable onPress={onPress} style={styles.dateBtn}>
        <Text style={styles.dateText}>{fmtReadable(value)}</Text>
      </Pressable>
    </View>
  );
}

/* ---------------- Nutrition Facts ---------------- */

export function NutritionFacts({
  n,
  basisText,
  servingSizeText,
}: {
  n: NutriValues;
  basisText: string;
  servingSizeText?: string | null;
}) {
  const dv = (val?: number, total?: number) =>
    typeof val === "number" && total ? `${Math.round((val / total) * 100)}%` : "—%";

  const line = (
    label: string,
    amt: string,
    pct?: string,
    bold?: boolean,
    indent?: boolean
  ) => (
    <View key={label} style={[styles.nLine, indent && styles.nIndent]}>
      <Text style={[styles.nText, bold && styles.nBold]}>
        {label}
        <Text style={styles.nAmt}> {amt}</Text>
      </Text>
      <Text style={[styles.nPct, bold && styles.nBold]}>{pct ?? " "}</Text>
    </View>
  );

  const cleanBasis = basisText.replace(/\bper\s+per\b/i, "per").trim();
  const cleanServing = servingSizeText?.trim();
  const amountLabel =
    cleanServing && /^per\s+serving\b/i.test(cleanBasis)
      ? `Amount per serving: ${cleanServing}`
      : `Amount ${cleanBasis}`;

  return (
    <View style={styles.nCard}>
      <Text style={styles.nTitle}>Nutrition Facts</Text>
      <View style={styles.nThick} />
      <Text style={styles.nSub}>{amountLabel}</Text>
      <View style={styles.nThick} />

      <View style={styles.nCalRow}>
        <Text style={[styles.nText, styles.nBold]}>Calories</Text>
        <Text style={[styles.nText, styles.nBold]}>{fmt(n.calories_kcal)} </Text>
      </View>
      <View style={styles.nHair} />

      <Text style={[styles.nSub, { textAlign: "right" }]}>% Daily Value*</Text>
      <View style={styles.nHair} />

      {line("Total Fat", `${fmt(n.fat_g)} g`, dv(n.fat_g, DV.fat_g), true)}
      {line(
        "Saturated Fat",
        `${fmt(n.satfat_g)} g`,
        dv(n.satfat_g, DV.satfat_g),
        false,
        true
      )}
      {line("Trans Fat", `${fmt(n.transfat_g)} g`, undefined, false, true)}
      <View style={styles.nHair} />

      {line(
        "Cholesterol",
        `${fmt(n.cholesterol_mg)} mg`,
        dv(n.cholesterol_mg, DV.cholesterol_mg),
        true
      )}
      {line("Sodium", `${fmt(n.sodium_mg)} mg`, dv(n.sodium_mg, DV.sodium_mg), true)}
      <View style={styles.nHair} />

      {line(
        "Total Carbohydrate",
        `${fmt(n.carbs_g)} g`,
        dv(n.carbs_g, DV.carbs_g),
        true
      )}
      {line("Dietary Fiber", `${fmt(n.fiber_g)} g`, dv(n.fiber_g, DV.fiber_g), false, true)}
      {line("Total Sugars", `${fmt(n.sugars_g)} g`, undefined, false, true)}
      {line(
        "Includes Added Sugars",
        `${fmt(n.added_sugars_g)} g`,
        dv(n.added_sugars_g, DV.added_sugars_g),
        false,
        true
      )}
      <View style={styles.nHair} />

      {line("Protein", `${fmt(n.protein_g)} g`, dv(n.protein_g, DV.protein_g), true)}

      <View style={styles.nThick} />
      <Text style={styles.nFoot}>
        *% Daily Value tells you how much a nutrient in a serving of food
        contributes to a daily diet. 2,000 calories a day is used for general
        nutrition advice.
      </Text>
    </View>
  );
}

/* ---------------- helpers ---------------- */


function toProductDTO(n?: Nutrition) {
  if (!n) return undefined;
  return {
    name: n.name,
    brand: n.brand,
    image: n.image ?? null,
    servingSizeText: n.serving_size_text,
    hasServingData: n.hasServingData,
    servingsCount: n.servings_count ?? null, // <- null instead of undefined
    per100g: n.per100g,
    perServing: n.perServing,
    source: "OFF" as const,
  };
}


function fmt(n?: number) {
  return typeof n === "number" ? Number(n.toFixed(1)).toString() : "—";
}

function parseFirstNumber(s?: string): number | undefined {
  if (!s) return undefined;
  const m = String(s).match(/[\d.]+/);
  return m ? parseFloat(m[0]) : undefined;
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

// NEW: format stored ISO for display
function fmtReadable(iso?: string | null) {
  if (!iso) return "Select date";
  const d = parseISODate(iso);
  if (isNaN(d.getTime())) return "Select date";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

async function fetchOFF(code: string): Promise<Nutrition> {
  const barcode = code.trim();
  const url = `https://world.openfoodfacts.net/api/v2/product/${encodeURIComponent(
    barcode
  )}?fields=product_name,brands,nutriments,serving_size,servings,serving_quantity,serving_size_unit,quantity,product_quantity,image_front_small_url,image_url`;

  const r = await fetch(url, {
    headers: {
      "User-Agent": "dexio-class-app/1.0 (PUPR demo)",
      Accept: "application/json",
    },
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);

  const j = await r.json();
  if (j?.status !== 1 || !j?.product) throw new Error("Product not found");

  const p = j.product;
  const n = p.nutriments || {};
  const img = p.image_front_small_url || p.image_url || null;

  const servingSizeText: string | undefined = p.serving_size || undefined;
  const servingQty =
    parseFirstNumber(p.serving_quantity) ?? parseFirstNumber(p.serving_size);
  const packQty =
    typeof p.product_quantity === "number"
      ? p.product_quantity
      : parseFirstNumber(p.quantity);
  const explicitServings =
    typeof p.servings === "number" ? p.servings : undefined;
  const computedServings = servingQty && packQty ? packQty / servingQty : undefined;
  const servingsCount = explicitServings ?? computedServings;

  const pick = (a: any, b: any) => (has(a) ? a : has(b) ? b : undefined);
  const sodium100G = pick(n["sodium_100g"], undefined);
  const sodiumServ = pick(n["sodium_serving"], undefined);
  const salt100G = pick(n["salt_100g"], undefined);
  const saltServ = pick(n["salt_serving"], undefined);

  const sodiumMg100 =
    has(sodium100G) ? sodium100G * 1000 : has(salt100G) ? salt100G * 1000 * 0.393 : undefined;
  const sodiumMgServ =
    has(sodiumServ) ? sodiumServ * 1000 : has(saltServ) ? saltServ * 1000 * 0.393 : undefined;

  const cholUnit = n["cholesterol_unit"] as string | undefined;

  const per100g: NutriValues = {
    calories_kcal: pick(n["energy-kcal_100g"], undefined),
    fat_g: pick(n["fat_100g"], undefined),
    satfat_g: pick(n["saturated-fat_100g"], undefined),
    transfat_g: pick(n["trans-fat_100g"], undefined),
    cholesterol_mg: toMgFromOFF(n["cholesterol_100g"], cholUnit),
    sodium_mg: sodiumMg100,
    carbs_g: pick(n["carbohydrates_100g"], undefined),
    fiber_g: pick(n["fiber_100g"], undefined),
    sugars_g: pick(n["sugars_100g"], undefined),
    added_sugars_g: pick(n["added-sugars_100g"], undefined),
    protein_g: pick(n["proteins_100g"], undefined),
  };

  const perServing: NutriValues = {
    calories_kcal: pick(n["energy-kcal_serving"], undefined),
    fat_g: pick(n["fat_serving"], undefined),
    satfat_g: pick(n["saturated-fat_serving"], undefined),
    transfat_g: pick(n["trans-fat_serving"], undefined),
    cholesterol_mg: toMgFromOFF(n["cholesterol_serving"], cholUnit),
    sodium_mg: sodiumMgServ,
    carbs_g: pick(n["carbohydrates_serving"], undefined),
    fiber_g: pick(n["fiber_serving"], undefined),
    sugars_g: pick(n["sugars_serving"], undefined),
    added_sugars_g: pick(n["added-sugars_serving"], undefined),
    protein_g: pick(n["proteins_serving"], undefined),
  };

  const hasServingData = Object.values(perServing).some((v) => has(v));

  return {
    name: p.product_name,
    brand: p.brands,
    image: img,
    serving_size_text: servingSizeText,
    servings_count: servingsCount,
    hasServingData,
    per100g,
    perServing,
  };
}

/* ---- helpers ---- */
function toMgFromOFF(val?: any, unit?: string): number | undefined {
  if (!has(val)) return undefined;
  if (!unit) return val;
  const u = unit.toLowerCase();
  if (u === "mg") return val < 1 ? val * 1000 : val;
  if (u === "g") return val * 1000;
  if (u === "µg" || u === "ug") return val / 1000;
  return val;
}
function has(x: any) {
  return typeof x === "number" && isFinite(x);
}

// ~30% smaller
const NF_SCALE = 0.8;   // Nutrition Facts
const ITEM_SCALE = 0.8; // Scanned item cards

const ns  = (n: number) => Math.round(n * NF_SCALE);   // nutrition scaler
const isz = (n: number) => Math.round(n * ITEM_SCALE); // item-card scaler

/* ---------------- styles ---------------- */

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#f2f2f2" },

  cameraSection: { height: "18.75%", backgroundColor: "black" },
  camera: { width: "100%", height: "100%" },

  collapseHeader: {
  marginTop: 6,
  paddingHorizontal: 12,
  paddingVertical: 10,
  borderRadius: 12,
  backgroundColor: "#eef2f7",
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "space-between",
},
collapseTitle: {
  fontSize: 14,
  fontWeight: "700",
  color: "#111",
},


  list: { flex: 1 },

  headerWrap: { padding: 16, paddingBottom: 8 },
  barcodeText: { color: "#444" },

  scanStatusPill: {
  paddingHorizontal: 10,
  paddingVertical: 6,
  borderRadius: 999,
},
scanStatusOn: { backgroundColor: "#16a34a" },   // green
scanStatusOff:{ backgroundColor: "#b91c1c" },   // red
scanStatusText:{ color: "#fff", fontWeight: "800", letterSpacing: 0.2 },
inStockPill: {
  backgroundColor: "#16a34a",
  paddingHorizontal: isz(10),
  paddingVertical: isz(6),
  borderRadius: isz(999),
  marginTop: isz(6),
},
inStockPillText: {
  color: "#fff",
  fontWeight: "800",
  letterSpacing: 0.2,
},


  banner: {
    backgroundColor: "#1e7f34",
    paddingVertical: 6,
    paddingHorizontal: 10,
    borderRadius: 8,
    alignSelf: "flex-start",
    marginTop: 8,
  },
  bannerText: { color: "white", fontWeight: "700" },

  uploadBtn: {
  alignSelf: "flex-start",
  marginTop: 8,
  marginBottom: 8,
  paddingHorizontal: 16,
  paddingVertical: 10,
  borderRadius: 999,
  backgroundColor: "#2b73ff",
  shadowColor: "#000",
  shadowOpacity: 0.12,
  shadowRadius: 6,
  elevation: 2,
},
uploadBtnDisabled: {
  backgroundColor: "#9bb8ff",
  opacity: 0.7,
},
uploadBtnText: {
  color: "#fff",
  fontWeight: "800",
  letterSpacing: 0.2,
},


  card: {
    width: "100%",
    backgroundColor: "white",
    borderRadius: 12,
    padding: 12,
    shadowColor: "#000",
    shadowOpacity: 0.12,
    shadowRadius: 6,
    elevation: 2,
    marginTop: 10,
  },
  productHeader: { flexDirection: "row", gap: 12, alignItems: "center" },
  thumb: { width: 56, height: 56, borderRadius: 8, backgroundColor: "#eee" },
  thumbPlaceholder: {
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "#efefef",
  },
  title: { fontSize: 16, fontWeight: "700" },
  subtle: { color: "#666", marginTop: 2 },
  errorText: { color: "#b00020", fontWeight: "600" },

  /* toggle */
  toggleRow: {
    flexDirection: "row",
    gap: 8,
    marginTop: 10,
    marginBottom: 6,
  },
  toggleBtn: {
    flex: 1,
    minWidth: 0,
    paddingVertical: 8,
    paddingHorizontal: 12,
    borderRadius: 20,
    backgroundColor: "#eee",
    alignItems: "center",
    justifyContent: "center",
  },
  toggleBtnActive: { backgroundColor: "#2b73ff" },
  toggleBtnDisabled: { backgroundColor: "#e3e3e3" },
  toggleText: {
    color: "#333",
    fontWeight: "600",
    flexShrink: 1,
    textAlign: "center",
  },
  toggleTextActive: { color: "white" },
  toggleTextDisabled: { color: "#888" },

  /* nutrition facts */
  nCard: {
    marginTop: 8,
    borderColor: "#000",
    borderWidth: 2,
    padding: ns(10),
  },
  nTitle: { fontSize: ns(22), fontWeight: "800" },
  nThick: { height: Math.max(1, ns(6)), backgroundColor: "#000", marginVertical: ns(6) },
  nHair:  { height: 1, backgroundColor: "#000", marginVertical: ns(4) },
  nSub:   { fontSize: ns(12), color: "#000" },
  nCalRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "flex-end", paddingVertical: ns(4) },
  nLine:  { flexDirection: "row", justifyContent: "space-between", paddingVertical: ns(2) },
  nIndent:{ paddingLeft: ns(14) },
  nText:  { fontSize: ns(14), color: "#000" },
  nBold:  { fontWeight: "700" },
  nAmt:   { fontWeight: "400" },
  nPct:   { fontSize: ns(14), color: "#000" },
  nFoot:  { fontSize: ns(10), color: "#000", marginTop: ns(6) },

  /* list */
  listTitle: { fontSize: 16, fontWeight: "700", marginTop: 8 },

  /* scanned item card */
  itemCard: {
    marginHorizontal: 16,
    backgroundColor: "white",
    borderRadius: isz(16),
    padding: isz(16),
    position: "relative",
    overflow: "hidden",
    alignItems: "center",
    gap: isz(6),
    elevation: 1,
  },

  row: {
    marginHorizontal: 16,
    backgroundColor: "white",
    borderRadius: 14,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 100,
    elevation: 1,
  },

  /* top image */
  rowImg: {
    width: isz(96),
    height: isz(96),
    borderRadius: isz(12),
    backgroundColor: "#eee",
    alignSelf: "center",
    resizeMode: "contain",
  },

  rowBody: { flex: 1, minWidth: 0 },

  rowName: { fontWeight: "700", fontSize: isz(16), textAlign: "center" },
  rowBrand: { color: "#666", fontSize: isz(12), textAlign: "center" },

  /* qty stepper */
  qtyWrap: {
    marginTop: isz(6),
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#eef2f7",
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
  qtyBtnText: { fontSize: isz(18), fontWeight: "700", color: "#2b73ff" },
  qtyNum: { minWidth: isz(22), textAlign: "center", fontWeight: "700" },

  /* expiry controls */
  expiryWrap: { marginTop: isz(10), alignSelf: "stretch" },
  sameRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: isz(6),
  },
  sameLabel: { fontSize: isz(12), color: "#555", fontWeight: "600" },

  /* date rows */
  dateRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: isz(8),
    marginBottom: isz(6),
  },
  dateLabel: { flexShrink: 1, fontSize: isz(12), color: "#333", marginRight: isz(8) },
  dateBtn: {
    paddingHorizontal: isz(12),
    paddingVertical: isz(8),
    borderRadius: isz(10),
    backgroundColor: "#eef2f7",
    minWidth: isz(140),
    maxWidth: "60%",
    alignItems: "center",
  },
  dateText: { fontSize: isz(14), fontWeight: "600", color: "#111", textAlign: "center" },

  /* reminder rows */
  reminderWrap: { marginTop: isz(10), gap: isz(6), marginBottom: isz(6) },
  remRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  remLabel: { fontSize: isz(12), color: "#333", fontWeight: "600" },

  /* shared select button look */
  selectBtn: {
    paddingHorizontal: isz(12),
    paddingVertical: isz(8),
    borderRadius: isz(10),
    backgroundColor: "#eef2f7",
    minWidth: isz(140),
    alignItems: "center",
  },
  selectBtnText: { fontSize: isz(14), fontWeight: "600", color: "#111" },

  /* TRASH fixed top-right */
  trashFixed: {
    position: "absolute",
    top: isz(12),
    right: isz(12),
    zIndex: 10,
    width: isz(44),
    height: isz(44),
    borderRadius: isz(22),
    backgroundColor: "#d9534f",
    justifyContent: "center",
    alignItems: "center",
    elevation: 3,
  },

  /* modal */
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

  /* category row on card */
  catRow: {
    marginTop: isz(8),
    alignSelf: "stretch",
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  catLabel: { fontSize: isz(12), color: "#333", fontWeight: "600" },
  catPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: isz(12),
    paddingVertical: isz(8),
    borderRadius: isz(20),
    backgroundColor: "#eef2f7",
    maxWidth: "70%",
  },
  catPillText: { fontSize: isz(13), fontWeight: "700", color: "#111" },

  /* bottom sheet */
  sheetOverlay: {
    flex: 1,
    backgroundColor: "rgba(0,0,0,0.35)",
    justifyContent: "flex-end",
  },
  sheetCard: {
    backgroundColor: "#fff",
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 16,
    paddingBottom: 24,
    maxHeight: "80%",
  },
  sheetItemRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  sheetTrashBtn: {
    padding: 6,
    borderRadius: 8,
  },
  sheetTrashBtnDisabled: { opacity: 0.5 },
  sheetHandle: {
    height: 4,
    width: 44,
    borderRadius: 2,
    backgroundColor: "#e5e7eb",
    alignSelf: "center",
    marginBottom: 10,
  },
  sheetTitle: { fontSize: 16, fontWeight: "800", marginBottom: 8, color: "#111827" },
  sheetSearch: {
    borderRadius: 12,
    backgroundColor: "#f3f4f6",
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#111827",
    marginBottom: 10,
  },
  sheetRememberRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingVertical: 8,
    marginBottom: 6,
  },
  sheetRememberLabel: { fontSize: 13, color: "#111827", fontWeight: "600" },
  sheetItem: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#f9fafb",
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 12,
    marginBottom: 6,
  },
  sheetItemSelected: { backgroundColor: "#e5edff" },
  sheetItemText: { fontSize: 14, color: "#111827", fontWeight: "600" },
  sheetAddRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
  },
  sheetAddInput: {
    flex: 1,
    borderRadius: 12,
    backgroundColor: "#f3f4f6",
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14,
    color: "#111827",
  },
  sheetAddBtn: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    backgroundColor: "#2b73ff",
  },
  sheetAddBtnText: { color: "#fff", fontWeight: "700" },
});
