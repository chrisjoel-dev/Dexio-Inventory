// Frontend/services/api.ts
import OpenAI from "openai";
import { Platform } from "react-native";
import { SYSTEM_PROMPTS } from "../../FrontEnd/prompts/systemprompt"; // ⬅️ nuevo import
import { getSession } from "./session";
import { LEAD_DAY_OPTIONS, type ReminderCadence } from "@/lib/reminderOptions";

/** -------------------- OpenAI setup -------------------- */
const openai = new OpenAI({
  apiKey: process.env.EXPO_PUBLIC_OPENAI_API_KEY,
  dangerouslyAllowBrowser: true,
});

/** -------------------- API base URL -------------------- */
const ENV_BASE = process.env.EXPO_PUBLIC_API_URL?.replace(/\/$/, "") || "";
const FALLBACK =
  Platform.OS === "android" ? "http://10.0.2.2:4000" : "http://localhost:4000";
export const API_BASE = ENV_BASE || FALLBACK;

/** -------------------- Inventory types -------------------- */
export type UploadItem = {
  barcode: string;
  product?: {
    name?: string;
    brand?: string;
    image?: string | null;
    servingSizeText?: string;
    hasServingData: boolean;
    servingsCount?: number | null;
    per100g?: Record<string, number | undefined>;
    perServing?: Record<string, number | undefined>;
    source?: "OFF" | "USDA" | "manual";
  };
  item: {
    quantity: number;
    expiryDates: (string | null)[];
    category?: string | null;
    rememberCategory?: boolean;
    reminderLeadDays?: number | null;
    reminderCadence?: ReminderCadence;
    addedVia?: "scanner" | "manual";
  };
};

export type BulkUploadResultItem = {
  barcode: string;
  beforeQty: number;
  addedQty: number;
  afterQty: number;
  categoryApplied?: string | null;
};

export type InventoryListProduct = {
  _id?: string;
  name?: string;
  brand?: string | null;
  image?: string | null;
  servingSizeText?: string | null;
  hasServingData?: boolean;
  servingsCount?: number | null;
  perServing?: Record<string, number | undefined>;
  per100g?: Record<string, number | undefined>;
  source?: "OFF" | "USDA" | "manual";
};

export type InventoryListItem = {
  _id: string;
  quantity: number;
  category?: string | null;
  expiryDates?: (string | null)[];
  addedVia?: "scanner" | "manual";
  productId?: InventoryListProduct | null;
};

export type ApiUserPreferences = {
  notificationsEnabled: boolean;
  reminderDefaults: {
    leadDays: number;
    cadence: ReminderCadence;
  };
};

export type ApiUserPreferencesUpdate = Partial<{
  notificationsEnabled: boolean;
  reminderDefaults: Partial<{
    leadDays: number;
    cadence: ReminderCadence;
  }>;
}>;

/** -------------------- Inventory API -------------------- */
export async function apiSuggestCategory(
  householdId: string,
  barcode: string
): Promise<ApiOk<{ category: string | null; source?: "map" | null }> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    const headers: Record<string, string> = {};
    if (sess?.token) headers.Authorization = `Bearer ${sess.token}`;
    const url = `${API_BASE}/inventory/category-suggest?householdId=${encodeURIComponent(
      householdId
    )}&barcode=${encodeURIComponent(barcode)}`;
    const res = await fetch(url, { headers });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    return {
      ok: true,
      data: { category: json.category ?? null, source: json.source ?? null },
      status: res.status,
    };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiFetchHouseholdSettings(
  householdId: string
): Promise<ApiOk<{ categories: string[] }> | ApiErr> {
  try {
    const res = await fetch(
      `${API_BASE}/household/settings?householdId=${encodeURIComponent(householdId)}`
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const categories: string[] = json?.settings?.categories ?? [];
    return { ok: true, data: { categories }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiFetchInventoryList(
  householdId: string
): Promise<ApiOk<{ items: InventoryListItem[] }> | ApiErr> {
  try {
    const res = await fetch(
      `${API_BASE}/inventory/list?householdId=${encodeURIComponent(householdId)}`
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return {
        ok: false,
        error: (json as any)?.error || `HTTP ${res.status}`,
        status: res.status,
      };
    }
    const items = Array.isArray((json as any)?.items)
      ? ((json as any).items as InventoryListItem[])
      : [];
    return { ok: true, data: { items }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiBulkUploadInventory(input: {
  householdId: string;
  items: UploadItem[];
  categoriesOverride?: string[];
}): Promise<
  ApiOk<{ ok: true; upserted: number; results: BulkUploadResultItem[] }> | ApiErr
> {
  try {
    const sess = await getSession().catch(() => null);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (sess?.token) headers.Authorization = `Bearer ${sess.token}`;
    if (sess?.userId) headers["X-User-Id"] = sess.userId;

    const res = await fetch(`${API_BASE}/inventory/bulk-upload`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        householdId: input.householdId,
        categoriesOverride: input.categoriesOverride,
        items: input.items,
      }),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      const details =
        Array.isArray(json?.details) && json.details.every((d: any) => typeof d === "string")
          ? (json.details as string[])
          : undefined;
      const detailSuffix = details?.length ? ` (${details.join("; ")})` : "";
      const errorMessage = `${json?.error || `HTTP ${res.status}`}${detailSuffix}`;
      return {
        ok: false,
        error: errorMessage,
        status: res.status,
        code: typeof json?.code === "string" ? json.code : undefined,
        details,
      };
    }
    return {
      ok: true,
      data: {
        ok: true,
        upserted: Number(json.upserted || 0),
        results: Array.isArray(json.results) ? (json.results as BulkUploadResultItem[]) : [],
      },
      status: res.status,
    };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

/** -------------------- Types -------------------- */
export type ApiUser = {
  _id: string;
  name: string;
  email: string;
  userId: string;
  householdId: string;
  createdAt: string;
  emailVerified?: boolean;
};

export type ApiOk<T> = { ok: true; data: T; status: number };
export type ApiErr = {
  ok: false;
  error: string;
  status: number;
  code?: string;
  details?: string[];
};

/** -------------------- Core fetch helpers -------------------- */
async function postJSON<T>(path: string, body: any): Promise<ApiOk<T> | ApiErr> {
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    return { ok: true, data: json as T, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

async function postJSONAuth<T>(path: string, body: any): Promise<ApiOk<T> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (sess?.token) headers.Authorization = `Bearer ${sess.token}`;
    if (sess?.userId) headers["X-User-Id"] = sess.userId;
    const res = await fetch(`${API_BASE}${path}`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    return { ok: true, data: json as T, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

/** -------------------- Auth API -------------------- */
export function apiRegister(input: { name: string; email: string; password: string }) {
  return postJSON<{ ok: true; user: ApiUser }>("/auth/register", input);
}
export function apiLogin(input: { email: string; password: string }) {
  return postJSON<{ ok: true; user: ApiUser; token?: string }>("/auth/login", input);
}
export function apiVerifyEmail(input: { email: string; code: string }) {
  return postJSON<{ ok: true; user: ApiUser; message?: string; token?: string }>(
    "/auth/verify",
    input
  );
}
export function apiResendVerification(input: { email: string }) {
  return postJSON<{ ok: true; message: string }>("/auth/resend-verification", input);
}
export function apiForgot(input: { email: string }) {
  return postJSON<{ ok: true; message: string }>("/auth/forgot", input);
}
export function apiReset(input: { email: string; code: string; newPassword: string }) {
  return postJSON<{ ok: true; message: string }>("/auth/reset", input);
}

/** -------------------- Chat & HealthCheck -------------------- */
export const apiService = {
  async sendMessage(
    message: string,
    conversationHistory: { role: "user" | "assistant"; content: string }[] = [],
    type: "chat" | "recipe" | "diet" = "chat"
  ): Promise<{ success: boolean; response?: string; error?: string }> {
    try {
      const systemPrompt = SYSTEM_PROMPTS[type];

      const response = await openai.chat.completions.create({
        model: "gpt-4.1-nano",
        messages: [
          { role: "system", content: systemPrompt },
          ...conversationHistory,
          { role: "user", content: message },
        ],
        temperature: 0.7,
        max_tokens: 1000,
      });
      const content = response.choices[0]?.message?.content || "No response generated.";
      return { success: true, response: content };
    } catch (error: any) {
      console.error("OpenAI Error:", error);
      return { success: false, error: "Failed to get response from AI assistant" };
    }
  },

  async healthCheck(): Promise<{ status: string }> {
    try {
      await openai.models.list();
      return { status: "ok" };
    } catch (error) {
      console.error("Health check failed:", error);
      throw new Error("AI service is not responding");
    }
  },
};

/** -------------------- Onboarding -------------------- */
export type OnboardingForm = {
  dietStyles?: string[];
  dietOther?: string;
  allergies?: string[];
  allergyOther?: string;
  skill?: string;
  avoidIngredients?: string;
  appliances?: string[];
  applianceOther?: string;
  nudgesOn?: boolean;
  nudgeLead?: "Same day" | "1 day" | "3 days" | "1 week" | "2 weeks";
  measurement?: "US" | "Metric";
  goal?: string;
  activity?: "Sedentary" | "Light" | "Moderate" | "Active" | "Very active";
  dob?: string;
  age?: string;
  heightCm?: string;
  heightFt?: string;
  heightIn?: string;
  weightKg?: string;
  weightLb?: string;
  consent?: "Yes" | "No";
};

const DEFAULT_ONBOARDING_FORM: OnboardingForm = {
  dietStyles: [],
  allergies: [],
  appliances: [],
  measurement: "US",
  nudgesOn: true,
  nudgeLead: "1 week",
};

const ALLOWED_NUDGE_LEADS: NonNullable<OnboardingForm["nudgeLead"]>[] = [
  "Same day",
  "1 day",
  "3 days",
  "1 week",
  "2 weeks",
];

const ALLOWED_ACTIVITY: NonNullable<OnboardingForm["activity"]>[] = [
  "Sedentary",
  "Light",
  "Moderate",
  "Active",
  "Very active",
];

function normalizeOnboardingForm(form: OnboardingForm | null | undefined): OnboardingForm {
  if (!form) return { ...DEFAULT_ONBOARDING_FORM };
  const toArray = (value: unknown) =>
    Array.isArray(value)
      ? (value as unknown[])
          .map((entry) => (typeof entry === "string" ? entry : String(entry ?? "")))
          .map((entry) => entry.trim())
          .filter(Boolean)
      : [];
  const isValidLead = (value: unknown): value is NonNullable<OnboardingForm["nudgeLead"]> =>
    typeof value === "string" && ALLOWED_NUDGE_LEADS.includes(value as any);
  const isValidActivity = (
    value: unknown
  ): value is NonNullable<OnboardingForm["activity"]> =>
    typeof value === "string" && ALLOWED_ACTIVITY.includes(value as any);
  return {
    ...DEFAULT_ONBOARDING_FORM,
    ...form,
    dietStyles: toArray((form as any).dietStyles),
    allergies: toArray((form as any).allergies),
    appliances: toArray((form as any).appliances),
    measurement: form?.measurement === "Metric" ? "Metric" : "US",
    nudgesOn: typeof form?.nudgesOn === "boolean" ? form.nudgesOn : true,
    nudgeLead: isValidLead(form?.nudgeLead) ? form.nudgeLead : "1 week",
    activity: isValidActivity(form?.activity) ? form.activity : undefined,
    consent: form?.consent === "Yes" || form?.consent === "No" ? form.consent : undefined,
  };
}

export async function apiGetOnboardingForm(): Promise<
  ApiOk<{ form: OnboardingForm }> | ApiErr
> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    let url = appendUserQuery(`${API_BASE}/onboarding/form`, sess.userId);
    const joinWithQuery = (key: string, value: string | undefined | null) => {
      if (!value) return;
      const join = url.includes("?") ? "&" : "?";
      url = `${url}${join}${key}=${encodeURIComponent(value)}`;
    };
    joinWithQuery("email", sess.email);
    joinWithQuery("householdId", sess.householdId);
    const headers = buildAuthHeaders(sess.token);
    if (sess.userId) headers["X-User-Id"] = sess.userId;
    if (sess.email) headers["X-User"] = sess.email;
    if (sess.householdId) headers["X-Household-Id"] = sess.householdId;
    const res = await fetch(url, { headers });
    if (res.status === 404) {
      return {
        ok: true,
        data: { form: { ...DEFAULT_ONBOARDING_FORM } },
        status: res.status,
      };
    }
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const form = normalizeOnboardingForm(json?.form as OnboardingForm | undefined);
    return { ok: true, data: { form }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiGetUserProfile(): Promise<
  ApiOk<{ user: { _id: string | null; userId: string | null; email: string | null; name: string | null; householdId: string | null }; onboarding: OnboardingForm }> | ApiErr
> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    let url = `${API_BASE}/api/user/me/profile`;
    const headers = buildAuthHeaders(sess.token);
    if (sess.userId) headers["X-User-Id"] = sess.userId;
    if (sess.email) headers["X-User"] = sess.email;
    if (sess.householdId) headers["X-Household-Id"] = sess.householdId;

    const res = await fetch(url, { headers });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const onboarding = normalizeOnboardingForm(json?.onboarding as OnboardingForm | undefined);
    const user = json?.user ?? {};
    const safeUser = {
      _id: typeof user?._id === "string" ? user._id : user?._id ? String(user._id) : null,
      userId: typeof user?.userId === "string" ? user.userId : null,
      email: typeof user?.email === "string" ? user.email : null,
      name: typeof user?.name === "string" ? user.name : null,
      householdId: typeof user?.householdId === "string" ? user.householdId : null,
    };
    return { ok: true, data: { user: safeUser, onboarding }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export function apiSaveOnboarding(input: {
  householdId: string;
  userId: string;
  form: OnboardingForm;
}) {
  return postJSONAuth<{ ok: true }>("/onboarding/save", input);
}

/** -------------------- Inventory for OpenAI -------------------- */
export async function apiFetchInventoryForOpenAI(
  householdId: string
): Promise<ApiOk<{ items: any[] }> | ApiErr> {
  try {
    const res = await fetch(
      `${API_BASE}/inventory/list?householdId=${encodeURIComponent(householdId)}`
    );
    const json = await res.json();
    if (!res.ok || !json.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    return { ok: true, data: { items: json.items }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

/** -------------------- Recipes API -------------------- */
export type ApiRecipe = {
  _id: string;
  title: string;
  content: string;
  savedAt: string;
};

export async function apiListRecipes(
  householdId: string
): Promise<ApiOk<{ recipes: ApiRecipe[] }> | ApiErr> {
  try {
    const res = await fetch(
      `${API_BASE}/recipes/list?householdId=${encodeURIComponent(householdId)}`
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const recipes = Array.isArray(json?.recipes) ? (json.recipes as ApiRecipe[]) : [];
    return { ok: true, data: { recipes }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiSaveRecipe(input: {
  householdId: string;
  title: string;
  content: string;
  userId?: string;
}): Promise<ApiOk<{ ok: true; recipe: ApiRecipe }> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (sess?.token) headers.Authorization = `Bearer ${sess.token}`;
    const res = await fetch(`${API_BASE}/recipes/save`, {
      method: "POST",
      headers,
      body: JSON.stringify({
        householdId: input.householdId,
        title: input.title,
        content: input.content,
        userId: input.userId ?? sess?.userId,
      }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    return { ok: true, data: { ok: true, recipe: json.recipe as ApiRecipe }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiDeleteRecipe(
  householdId: string,
  recipeId: string
): Promise<ApiOk<{ ok: true }> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    const headers: Record<string, string> = {};
    if (sess?.token) headers.Authorization = `Bearer ${sess.token}`;
    const res = await fetch(
      `${API_BASE}/recipes/${encodeURIComponent(recipeId)}?householdId=${encodeURIComponent(
        householdId
      )}`,
      { method: "DELETE", headers }
    );
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    return { ok: true, data: { ok: true }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiUpdateRecipe(
  input: { householdId: string; id: string; title?: string; content?: string }
): Promise<ApiOk<{ ok: true; recipe: ApiRecipe }> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (sess?.token) headers.Authorization = `Bearer ${sess.token}`;
    const body: Record<string, unknown> = { householdId: input.householdId };
    if (typeof input.title === "string") body.title = input.title;
    if (typeof input.content === "string") body.content = input.content;
    const res = await fetch(`${API_BASE}/recipes/${encodeURIComponent(input.id)}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    return { ok: true, data: { ok: true, recipe: json.recipe as ApiRecipe }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiCountByBarcode(
  householdId: string,
  barcode: string
): Promise<ApiOk<{ quantity: number }> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    const headers: Record<string, string> = {};
    if (sess?.token) headers.Authorization = `Bearer ${sess.token}`;
    const url = `${API_BASE}/inventory/count-by-barcode?householdId=${encodeURIComponent(
      householdId
    )}&barcode=${encodeURIComponent(barcode)}`;
    const res = await fetch(url, { headers });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    return { ok: true, data: { quantity: Number(json.quantity || 0) }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiManualAddInventory(input: {
  householdId: string;
  product: {
    name: string;
    brand?: string;
    image?: string | null;
    servingSizeText?: string;
    perServing?: Record<string, number | undefined>;
  };
  item: {
    quantity: number;
    expiryDates: (string | null)[];
    category?: string | null;
    reminderLeadDays?: number | null;
    reminderCadence?: ReminderCadence;
    addedVia?: "scanner" | "manual";
  };
}): Promise<ApiOk<{ item: InventoryListItem }> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      // DEBUG ONLY: this lets the server return the real error instead of "internal error"
      "X-Debug": "1",
    };
    if (sess?.token) headers.Authorization = `Bearer ${sess.token}`;
    if (sess?.userId) headers["X-User-Id"] = sess.userId;

    const res = await fetch(`${API_BASE}/inventory/manual-add`, {
      method: "POST",
      headers,
      body: JSON.stringify(input),
    });

    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const item: InventoryListItem = json.item;
    return { ok: true, data: { item }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}


export async function apiUpdateInventoryItem(
  householdId: string,
  itemId: string,
  input: {
    quantity?: number;
    category?: string | null;
    expiryDates?: (string | null)[];
    reminderLeadDays?: number | null;
    reminderCadence?: ReminderCadence;
    product?: {
      name?: string;
      brand?: string | null;
      image?: string | null;
      servingSizeText?: string | null;
      perServing?: Record<string, number | undefined>;
    };
  }
): Promise<ApiOk<{ item: InventoryListItem }> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    const headers: Record<string, string> = {
      "Content-Type": "application/json",
    };
    if (sess?.token) headers.Authorization = `Bearer ${sess.token}`;
    if (sess?.userId) headers["X-User-Id"] = sess.userId;

    const itemPayload: Record<string, unknown> = {};
    if (typeof input.quantity === "number") {
      itemPayload.quantity = input.quantity;
    }
    if (Object.prototype.hasOwnProperty.call(input, "category")) {
      itemPayload.category = input.category ?? null;
    }
    if (
      Object.prototype.hasOwnProperty.call(input, "expiryDates") &&
      Array.isArray(input.expiryDates)
    ) {
      itemPayload.expiryDates = input.expiryDates;
    }
    if (Object.prototype.hasOwnProperty.call(input, "reminderLeadDays")) {
      itemPayload.reminderLeadDays = input.reminderLeadDays ?? null;
    }
    if (Object.prototype.hasOwnProperty.call(input, "reminderCadence")) {
      itemPayload.reminderCadence = (input.reminderCadence as any) ?? "once";
    }

    let productPayload: Record<string, unknown> | undefined;
    if (input.product) {
      const productSource = input.product;
      productPayload = {};
      if (Object.prototype.hasOwnProperty.call(productSource, "name")) {
        productPayload.name = productSource.name;
      }
      if (Object.prototype.hasOwnProperty.call(productSource, "brand")) {
        productPayload.brand = productSource.brand ?? null;
      }
      if (Object.prototype.hasOwnProperty.call(productSource, "image")) {
        productPayload.image = productSource.image ?? null;
      }
      if (Object.prototype.hasOwnProperty.call(productSource, "servingSizeText")) {
        productPayload.servingSizeText = productSource.servingSizeText ?? null;
      }
      if (Object.prototype.hasOwnProperty.call(productSource, "perServing")) {
        const normalized: Record<string, number> = {};
        const source = productSource.perServing ?? {};
        for (const [key, value] of Object.entries(source)) {
          const n = typeof value === "number" ? value : Number(value);
          if (Number.isFinite(n)) normalized[key] = n;
        }
        productPayload.perServing = normalized;
      }
      if (productPayload && Object.keys(productPayload).length === 0) {
        productPayload = undefined;
      }
    }

    const body: Record<string, unknown> = { householdId };
    if (Object.keys(itemPayload).length > 0) {
      body.item = itemPayload;
    }
    if (productPayload) {
      body.product = productPayload;
    }

    const res = await fetch(`${API_BASE}/inventory/item/${encodeURIComponent(itemId)}`, {
      method: "PATCH",
      headers,
      body: JSON.stringify(body),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const item: InventoryListItem = json.item;
    return { ok: true, data: { item }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiUploadImage(localUri: string): Promise<ApiOk<{ url: string }> | ApiErr> {
  try {
    const form = new FormData();
    form.append("file", {
      uri: localUri,
      name: "photo.jpg",
      type: "image/jpeg",
    } as any);

    const res = await fetch(`${API_BASE}/upload/image`, {
      method: "POST",
      headers: { Accept: "application/json" },
      body: form,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.ok) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const url: string = json.url?.startsWith("http") ? json.url : `${API_BASE}${json.url}`;
    return { ok: true, data: { url }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export function apiUpdateHouseholdCategories(householdId: string, categories: string[]) {
  return postJSONAuth<{ ok: true; categories: string[] }>("/household/settings/categories", {
    householdId,
    categories,
  });
}

export function apiDeleteInventoryItems(householdId: string, itemIds: string[]) {
  return postJSONAuth<{ ok: true; deleted: number }>("/inventory/bulk-delete", {
    householdId,
    itemIds,
  });
}

export function apiMoveInventoryItems(
  householdId: string,
  itemIds: string[],
  category: string | null
) {
  return postJSONAuth<{ ok: true; matched: number; modified: number; category: string | null }>(
    "/inventory/bulk-move-category",
    {
      householdId,
      itemIds,
      category,
    }
  );
}

type HouseholdPermissionFlags = {
  canScan: boolean;
  canEdit: boolean;
  canAddManual: boolean;
};

export type ApiHouseholdMember = {
  userMongoId: string;
  appUserId: string | null;
  name: string | null;
  email: string | null;
  permissions: HouseholdPermissionFlags;
  joinedAt?: string | null;
  isCreator: boolean;
};

export type ApiHouseholdSummary = {
  household: {
    id: string | null;
    householdId: string | null;
    name?: string | null;
    creatorUserId?: string | null;
    createdAt?: string | null;
    memberCount?: number;
    appliances?: string[];
    applianceOther?: string | null;
  } | null;
  members: ApiHouseholdMember[];
};

export type ApiDeleteAccountResult = {
  deletedHouseholdIds: string[];
  detachedHouseholdIds: string[];
};

function buildAuthHeaders(
  token?: string | null,
  extra?: Record<string, string>
): Record<string, string> {
  const headers: Record<string, string> = extra ? { ...extra } : {};
  if (token) headers.Authorization = `Bearer ${token}`;
  return headers;
}

function appendUserQuery(path: string, userId?: string | null) {
  if (!userId) return path;
  const joinChar = path.includes("?") ? "&" : "?";
  return `${path}${joinChar}userId=${encodeURIComponent(userId)}`;
}

const VALID_LEAD_DAYS = new Set<number>(LEAD_DAY_OPTIONS.map((option) => option.value));
const VALID_CADENCES: ReminderCadence[] = ["once", "daily", "every2", "every3"];

function normalizeUserPreferences(payload: any): ApiUserPreferences {
  const rawLead = payload?.reminderDefaults?.leadDays;
  const parsedLead =
    typeof rawLead === "number" && Number.isFinite(rawLead) ? rawLead : Number(rawLead ?? NaN);
  const normalizedLead = Number.isFinite(parsedLead) ? Math.trunc(parsedLead) : NaN;
  const leadDays = VALID_LEAD_DAYS.has(normalizedLead) ? normalizedLead : 3;

  const rawCadence = payload?.reminderDefaults?.cadence;
  const cadence =
    typeof rawCadence === "string" && VALID_CADENCES.includes(rawCadence as ReminderCadence)
      ? (rawCadence as ReminderCadence)
      : "once";

  const notificationsEnabled =
    typeof payload?.notificationsEnabled === "boolean" ? payload.notificationsEnabled : true;

  return {
    notificationsEnabled,
    reminderDefaults: {
      leadDays,
      cadence,
    },
  };
}

/** -------------------- User Preferences -------------------- */
export async function apiFetchUserPreferences(): Promise<ApiUserPreferences> {
  const sess = await getSession().catch(() => null);
  if (!sess) throw new Error("not logged in");

  const url = appendUserQuery(`${API_BASE}/api/me/preferences`, sess.userId);
  const headers = buildAuthHeaders(sess.token);
  if (sess.userId) headers["X-User-Id"] = sess.userId;
  if (sess.email) headers["X-User"] = sess.email;
  if (sess.householdId) headers["X-Household-Id"] = sess.householdId;

  const res = await fetch(url, { headers });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.ok === false) {
    throw new Error(json?.error || `HTTP ${res.status}`);
  }
  return normalizeUserPreferences(json);
}

export async function apiUpdateUserPreferences(
  payload: ApiUserPreferencesUpdate
): Promise<ApiUserPreferences> {
  const sess = await getSession().catch(() => null);
  if (!sess) throw new Error("not logged in");

  const body: Record<string, unknown> = {};

  if (Object.prototype.hasOwnProperty.call(payload, "notificationsEnabled")) {
    body.notificationsEnabled = payload.notificationsEnabled;
  }

  if (payload.reminderDefaults) {
    const nextDefaults: Record<string, unknown> = {};
    if (
      Object.prototype.hasOwnProperty.call(payload.reminderDefaults, "leadDays") &&
      payload.reminderDefaults.leadDays !== undefined
    ) {
      nextDefaults.leadDays = payload.reminderDefaults.leadDays;
    }
    if (
      Object.prototype.hasOwnProperty.call(payload.reminderDefaults, "cadence") &&
      payload.reminderDefaults.cadence !== undefined
    ) {
      nextDefaults.cadence = payload.reminderDefaults.cadence;
    }
    if (Object.keys(nextDefaults).length > 0) {
      body.reminderDefaults = nextDefaults;
    }
  }

  if (Object.keys(body).length === 0) {
    return apiFetchUserPreferences();
  }

  const headers = buildAuthHeaders(sess.token, { "Content-Type": "application/json" });
  if (sess.userId) headers["X-User-Id"] = sess.userId;
  if (sess.email) headers["X-User"] = sess.email;
  if (sess.householdId) headers["X-Household-Id"] = sess.householdId;

  const url = appendUserQuery(`${API_BASE}/api/me/preferences`, sess.userId);
  const res = await fetch(url, {
    method: "PATCH",
    headers,
    body: JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json?.ok === false) {
    throw new Error(json?.error || `HTTP ${res.status}`);
  }
  return normalizeUserPreferences(json);
}

export async function apiGetMyHousehold(): Promise<ApiOk<ApiHouseholdSummary> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    const url = appendUserQuery(`${API_BASE}/api/household/me`, sess.userId);
    const headers = buildAuthHeaders(sess.token);
    const res = await fetch(url, { headers });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const data: ApiHouseholdSummary = {
      household: json.household ?? null,
      members: Array.isArray(json.members) ? json.members : [],
    };
    return { ok: true, data, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiInvite(email: string): Promise<ApiOk<{ ok: true }> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    const url = appendUserQuery(`${API_BASE}/api/household/invite`, sess.userId);
    const headers = buildAuthHeaders(sess.token, { "Content-Type": "application/json" });
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ email, userId: sess.userId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    return { ok: true, data: { ok: true }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiJoin(input: {
  email: string;
  code: string;
}): Promise<ApiOk<ApiHouseholdSummary> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    const url = appendUserQuery(`${API_BASE}/api/household/join`, sess.userId);
    const headers = buildAuthHeaders(sess.token, { "Content-Type": "application/json" });
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ ...input, userId: sess.userId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const data: ApiHouseholdSummary = {
      household: json.household ?? null,
      members: Array.isArray(json.members) ? json.members : [],
    };
    return { ok: true, data, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiGetMembers(): Promise<ApiOk<ApiHouseholdSummary> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    const url = appendUserQuery(`${API_BASE}/api/household/members`, sess.userId);
    const headers = buildAuthHeaders(sess.token);
    const res = await fetch(url, { headers });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const data: ApiHouseholdSummary = {
      household: {
        id: null,
        householdId: null,
        name: json.householdName ?? null,
        creatorUserId: json.creatorUserId ?? null,
      },
      members: Array.isArray(json.members) ? json.members : [],
    };
    return { ok: true, data, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiSetPermissions(input: {
  targetUserId: string;
  canScan?: boolean;
  canEdit?: boolean;
  canAddManual?: boolean;
}): Promise<ApiOk<ApiHouseholdSummary> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    const url = appendUserQuery(`${API_BASE}/api/household/permissions`, sess.userId);
    const headers = buildAuthHeaders(sess.token, { "Content-Type": "application/json" });
    const res = await fetch(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ ...input, userId: sess.userId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const data: ApiHouseholdSummary = {
      household: json.household ?? null,
      members: Array.isArray(json.members) ? json.members : [],
    };
    return { ok: true, data, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiLeaveHousehold(): Promise<ApiOk<ApiHouseholdSummary> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    const url = appendUserQuery(`${API_BASE}/api/household/leave`, sess.userId);
    const headers = buildAuthHeaders(sess.token, { "Content-Type": "application/json" });
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify({ userId: sess.userId }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const data: ApiHouseholdSummary = {
      household: json.household ?? null,
      members: Array.isArray(json.members) ? json.members : [],
    };
    return { ok: true, data, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiRemoveMember(userId: string): Promise<ApiOk<ApiHouseholdSummary> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    const path = appendUserQuery(`${API_BASE}/api/household/member/${encodeURIComponent(userId)}`, sess.userId);
    const headers = buildAuthHeaders(sess.token);
    const res = await fetch(path, { method: "DELETE", headers });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const data: ApiHouseholdSummary = {
      household: json.household ?? null,
      members: Array.isArray(json.members) ? json.members : [],
    };
    return { ok: true, data, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiUpdateAccountName(
  name: string
): Promise<
  ApiOk<{
    user: {
      _id: string | null;
      userId: string | null;
      email: string | null;
      name: string | null;
      householdId: string | null;
    };
  }> | ApiErr
> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    const url = appendUserQuery(`${API_BASE}/api/account/name`, sess.userId);
    const headers = buildAuthHeaders(sess.token, { "Content-Type": "application/json" });
    if (sess.userId) headers["X-User-Id"] = sess.userId;
    if (sess.email) headers["X-User"] = sess.email;
    if (sess.householdId) headers["X-Household-Id"] = sess.householdId;
    const res = await fetch(url, {
      method: "PATCH",
      headers,
      body: JSON.stringify({ name }),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const user = json?.user ?? {};
    const safeUser = {
      _id: typeof user?._id === "string" ? user._id : user?._id ? String(user._id) : null,
      userId: typeof user?.userId === "string" ? user.userId : null,
      email: typeof user?.email === "string" ? user.email : null,
      name: typeof user?.name === "string" ? user.name : null,
      householdId: typeof user?.householdId === "string" ? user.householdId : null,
    };
    return { ok: true, data: { user: safeUser }, status: res.status };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}

export async function apiDeleteAccount(): Promise<ApiOk<ApiDeleteAccountResult> | ApiErr> {
  try {
    const sess = await getSession().catch(() => null);
    if (!sess) return { ok: false, error: "not logged in", status: 0 };
    const url = appendUserQuery(`${API_BASE}/api/account`, sess.userId);
    const headers = buildAuthHeaders(sess.token, { "Content-Type": "application/json" });
    const res = await fetch(url, {
      method: "DELETE",
      headers,
      body: JSON.stringify({ userId: sess.userId, confirm: "delete-account" }),
    });
    const json: any = await res.json().catch(() => ({}));
    if (!res.ok || json?.ok === false) {
      return { ok: false, error: json?.error || `HTTP ${res.status}`, status: res.status };
    }
    const deletedHouseholdIds = Array.isArray(json.deletedHouseholdIds)
      ? (json.deletedHouseholdIds as Array<string | number | null | undefined>)
          .map((id) => (id == null ? null : String(id)))
          .filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
    const detachedHouseholdIds = Array.isArray(json.detachedHouseholdIds)
      ? (json.detachedHouseholdIds as Array<string | number | null | undefined>)
          .map((id) => (id == null ? null : String(id)))
          .filter((id): id is string => typeof id === "string" && id.length > 0)
      : [];
    return {
      ok: true,
      data: { deletedHouseholdIds, detachedHouseholdIds },
      status: res.status,
    };
  } catch (e: any) {
    return { ok: false, error: e?.message || "network error", status: 0 };
  }
}
