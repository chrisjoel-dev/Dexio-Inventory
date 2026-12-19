// services/session.ts
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import type { ReminderCadence } from "@/lib/reminderOptions";

export type ApiUser = {
  _id: string;
  userId?: string;       // short id (usr_xxx) if present
  householdId: string;
  name?: string;
  email?: string;
  emailVerified?: boolean;
};

export type Session = {
  token?: string;        // optional (no JWT yet)
  userId: string;        // prefer user.userId, fallback to _id
  householdId: string;
  name?: string;
  email?: string;
  preferences?: {
    notificationsEnabled: boolean;
    reminderDefaults: {
      leadDays: number;
      cadence: ReminderCadence;
    };
  };
};

const KEY = "session";

/* ---------- Safe wrappers (SecureStore if present, else AsyncStorage) ---------- */
async function setSecure(key: string, value: string) {
  const ss: any = SecureStore as any;
  try {
    if (typeof ss.setItemAsync === "function") {
      return await ss.setItemAsync(key, value);
    }
    // Older native name (some devices/dev-clients):
    if (typeof ss.setValueWithKeyAsync === "function") {
      return await ss.setValueWithKeyAsync(key, value);
    }
  } catch {
    // fall through to AsyncStorage
  }
  return AsyncStorage.setItem(key, value);
}

async function getSecure(key: string) {
  const ss: any = SecureStore as any;
  try {
    if (typeof ss.getItemAsync === "function") {
      return await ss.getItemAsync(key);
    }
    if (typeof ss.getValueWithKeyAsync === "function") {
      return await ss.getValueWithKeyAsync(key);
    }
  } catch {
    // fall through to AsyncStorage
  }
  return AsyncStorage.getItem(key);
}

async function deleteSecure(key: string) {
  const ss: any = SecureStore as any;
  try {
    if (typeof ss.deleteItemAsync === "function") {
      return await ss.deleteItemAsync(key);
    }
    if (typeof ss.deleteValueWithKeyAsync === "function") {
      return await ss.deleteValueWithKeyAsync(key);
    }
  } catch {
    // fall through to AsyncStorage
  }
  return AsyncStorage.removeItem(key);
}
/* ----------------------------------------------------------------------------- */

export async function saveSession(user: ApiUser, token?: string) {
  if (!user) throw new Error("saveSession: missing user");

  const userId = user.userId || user._id;
  const householdId = user.householdId;

  const sess: Session = {
    token,
    userId,
    householdId,
    name: user.name,
    email: user.email,
  };

  await setSecure(KEY, JSON.stringify(sess));
}

export async function getSession(): Promise<Session> {
  const raw = await getSecure(KEY);
  if (!raw) throw new Error("Not logged in");
  return JSON.parse(raw) as Session;
}

export async function clearSession() {
  await deleteSecure(KEY);
}

export async function updateSession(partial: Partial<Session>) {
  const current = await getSecure(KEY);
  if (!current) return;
  const parsed = JSON.parse(current) as Session;
  const next = { ...parsed, ...partial };
  await setSecure(KEY, JSON.stringify(next));
}
