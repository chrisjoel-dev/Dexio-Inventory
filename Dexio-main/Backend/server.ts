// backend/server.ts
import fs from "fs";
import path from "path";

import express, {
  type NextFunction,
  type Request,
  type Response,
} from "express";
import multer, { type FileFilterCallback } from "multer";

import cors from "cors";
import crypto from "crypto";
import "dotenv/config";
import mongoose, { type ClientSession } from "mongoose";

// Models
import AuthToken from "./models/AuthToken"; // stores hashed codes (email-verify, password-reset)
import BarcodeCategoryMap from "./models/BarcodeCategoryMap";
import Household from "./models/Household";
import HouseholdSettings from "./models/HouseholdSettings";
import InventoryItem, { type ReminderCadence } from "./models/InventoryItem";
import Product from "./models/Product";
import User, {
  EMAIL_RE,
  PASSWORD_RE,
  type PhysicalActivityLevel,
  REMINDER_LEAD_DAY_OPTIONS,
  type ReminderDefaults,
  type ReminderLeadDaysOption,
} from "./models/User";
import Recipe from "./models/Recipe";

// Mailers
import {
  sendHouseholdInviteEmail,
  sendPasswordResetEmail,
  sendVerificationEmail,
} from "./utils/mailer";

const app = express();
app.use(express.json());
const UPLOAD_DIR = path.resolve(process.cwd(), "uploads");
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
app.use("/uploads", express.static(UPLOAD_DIR));

const INVENTORY_PRODUCT_FIELDS = "name brand image servingSizeText hasServingData servingsCount per100g perServing source";

/* ===================== CORS ===================== */
const corsOrigin =
  !process.env.CORS_ORIGIN || process.env.CORS_ORIGIN.includes("*")
    ? true
    : process.env.CORS_ORIGIN.split(",").map((s) => s.trim());
app.use(cors({ origin: corsOrigin }));

/* ===================== Health ===================== */
app.get("/health", (_req, res) => {
  type ConnState = 0 | 1 | 2 | 3 | 99;
  const stateLabels: Record<ConnState, string> = {
    0: "disconnected",
    1: "connected",
    2: "connecting",
    3: "disconnecting",
    99: "uninitialized",
  };
  const rs = (mongoose.connection.readyState as unknown as ConnState) ?? 99;
  res.json({ ok: true, mongo: stateLabels[rs] ?? "unknown" });
});

/* ============ Default categories (mirrors app) ============ */
const DEFAULT_CATEGORIES = [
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

/* ===================== Helpers ===================== */
const FIFTEEN_MIN = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const genCode5 = () => String(Math.floor(10000 + Math.random() * 90000)); // 5-digit
const genCode6 = () => String(Math.floor(100000 + Math.random() * 900000)); // 6-digit
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

function normalizeRegisterBody(body: unknown) {
  const b = (body ?? {}) as Partial<{ name: string; email: string; password: string }>;
  return { name: b.name?.trim() ?? "", email: b.email?.trim() ?? "", password: b.password ?? "" };
}
function normalizeLoginBody(body: unknown) {
  const b = (body ?? {}) as Partial<{ email: string; password: string }>;
  return { email: b.email?.trim() ?? "", password: b.password ?? "" };
}
function normalizeVerifyBody(body: unknown) {
  const b = (body ?? {}) as Partial<{ email: string; code: string }>;
  return { email: b.email?.trim() ?? "", code: b.code?.trim() ?? "" };
}
function normalizeResetBody(body: unknown) {
  const b = (body ?? {}) as Partial<{ email: string; code: string; newPassword: string }>;
  return { email: b.email?.trim() ?? "", code: b.code?.trim() ?? "", newPassword: b.newPassword ?? "" };
}

const PROTECTED_CATEGORY = "Uncategorized";
const PROTECTED_CATEGORY_KEY = PROTECTED_CATEGORY.toLowerCase();

function dedupeCats(arr: string[] = [], maxLen = 50) {
  const out: string[] = [];
  const seen = new Set<string>();
  for (const raw of arr) {
    const s = String(raw || "").trim().slice(0, maxLen);
    if (!s) continue;
    const key = s.toLowerCase();
    if (key === PROTECTED_CATEGORY_KEY || key === "all") {
      continue;
    }
    if (!seen.has(key)) {
      out.push(s);
      seen.add(key);
    }
  }
  return [PROTECTED_CATEGORY, ...out];
}
const REMINDER_CADENCE_VALUES: ReminderCadence[] = ["once", "daily", "every2", "every3"];
const DEFAULT_NOTIFICATIONS_ENABLED = true;
const REMINDER_LEAD_DAY_SET = new Set<number>(REMINDER_LEAD_DAY_OPTIONS);
const DEFAULT_REMINDER_DEFAULTS: ReminderDefaults = { leadDays: 3, cadence: "once" };

type ExpiryInput = Date | string | null | undefined;

function normalizeReminderLeadDays(input: unknown): number | null {
  if (input === null || input === undefined || input === "") return null;
  const num = typeof input === "number" ? input : Number(input);
  if (!Number.isFinite(num)) return null;
  const clamped = Math.max(0, Math.floor(num));
  return clamped;
}

function normalizeReminderCadence(input: unknown): ReminderCadence {
  if (typeof input === "string" && REMINDER_CADENCE_VALUES.includes(input as ReminderCadence)) {
    return input as ReminderCadence;
  }
  return "once";
}

function isValidReminderLeadDays(value: number | null): value is ReminderLeadDaysOption {
  return value !== null && REMINDER_LEAD_DAY_SET.has(value);
}

function resolveReminderDefaults(raw: any): ReminderDefaults {
  const base: ReminderDefaults = { ...DEFAULT_REMINDER_DEFAULTS };
  if (raw && typeof raw === "object") {
    const leadDays = normalizeReminderLeadDays((raw as any).leadDays);
    if (isValidReminderLeadDays(leadDays)) {
      base.leadDays = leadDays;
    }
    const cadence = (raw as any).cadence;
    if (typeof cadence === "string" && REMINDER_CADENCE_VALUES.includes(cadence as ReminderCadence)) {
      base.cadence = cadence as ReminderCadence;
    }
  }
  return base;
}

function getUserReminderDefaults(userLike: any): ReminderDefaults {
  return resolveReminderDefaults(userLike?.reminderDefaults);
}

function getUserNotificationsEnabled(userLike: any): boolean {
  const value = userLike?.notificationsEnabled;
  return typeof value === "boolean" ? value : DEFAULT_NOTIFICATIONS_ENABLED;
}

function buildPreferencesPayload(userLike: any) {
  return {
    notificationsEnabled: getUserNotificationsEnabled(userLike),
    reminderDefaults: getUserReminderDefaults(userLike),
  };
}

type PreferencesPatchBody = {
  notificationsEnabled?: unknown;
  reminderDefaults?: {
    leadDays?: unknown;
    cadence?: unknown;
  };
};

function normalizeExpiryDateArray(values: ExpiryInput[]): Date[] {
  return (values || [])
    .map((value) => {
      if (!value) return null;
      const d = value instanceof Date ? value : new Date(value);
      return Number.isNaN(d.getTime()) ? null : d;
    })
    .filter((d): d is Date => !!d)
    .sort((a, b) => a.getTime() - b.getTime());
}

function computeNextReminderAtFromDates(values: ExpiryInput[], leadDays: number | null): Date | null {
  if (leadDays === null) return null;
  const normalized = normalizeExpiryDateArray(values);
  if (!normalized.length) return null;
  const anchor = normalized[0].getTime() - leadDays * DAY_MS;
  if (Number.isNaN(anchor)) return null;
  return new Date(anchor);
}

const MAX_HOUSEHOLD_MEMBERS = 5;
const OBJECT_ID_RE = /^[a-f0-9]{24}$/i;

type PermissionFlags = {
  canScan: boolean;
  canEdit: boolean;
  canAddManual: boolean;
};
type PermissionKey = keyof PermissionFlags;

const FULL_PERMISSIONS: PermissionFlags = Object.freeze({
  canScan: true,
  canEdit: true,
  canAddManual: true,
});

const DEFAULT_MEMBER_PERMISSIONS: PermissionFlags = Object.freeze({
  canScan: true,
  canEdit: true,
  canAddManual: true,
});

const clonePermissions = (perms?: Partial<PermissionFlags> | null): PermissionFlags => ({
  canScan: !!perms?.canScan,
  canEdit: !!perms?.canEdit,
  canAddManual: !!perms?.canAddManual,
});

const cloneFullPermissions = () => ({ ...FULL_PERMISSIONS });
const cloneDefaultMemberPermissions = () => ({ ...DEFAULT_MEMBER_PERMISSIONS });

const normalizeEmail = (raw: unknown) => String(raw || "").trim().toLowerCase();

const generateHouseholdId = () => {
  const rand = crypto.randomUUID().replace(/-/g, "").slice(0, 10);
  return `hh_${rand}`;
};

const extractUserToken = (req: Request): string => {
  const candidates: unknown[] = [
    req.headers["x-user-id"],
    req.headers["x-user"],
    req.query.userId,
    req.query.user,
    req.query.uid,
    (req.body as any)?.userId,
    (req.body as any)?.user,
    (req.body as any)?.uid,
  ];
  for (const candidate of candidates) {
    if (typeof candidate === "string" && candidate.trim()) {
      return candidate.trim();
    }
    if (Array.isArray(candidate) && candidate.length) {
      const first = candidate[0];
      if (typeof first === "string" && first.trim()) {
        return first.trim();
      }
    }
  }
  return "";
};

async function loadUserByToken(token: string) {
  if (!token) return null;
  if (token.includes("@")) {
    return User.findOne({ email: token.toLowerCase() });
  }
  if (token.startsWith("usr_")) {
    return User.findOne({ userId: token });
  }
  if (OBJECT_ID_RE.test(token)) {
    return User.findById(token);
  }
  return null;
}

async function cleanupHouseholdArtifactsById(householdId: string) {
  if (!householdId) return;
  await Promise.all([
    InventoryItem.deleteMany({ householdId }),
    BarcodeCategoryMap.deleteMany({ householdId }),
    HouseholdSettings.deleteOne({ householdId }),
    Recipe.deleteMany({ householdId }),
  ]);
  await Household.deleteOne({ householdId });
}

async function cleanupHouseholdArtifacts(household: typeof Household.prototype | null) {
  if (!household) return;
  const householdId = String((household as any).householdId || "");
  const tasks = [
    InventoryItem.deleteMany({ householdId }),
    BarcodeCategoryMap.deleteMany({ householdId }),
    HouseholdSettings.deleteOne({ householdId }),
    Recipe.deleteMany({ householdId }),
  ] as Promise<unknown>[];
  if ((household as any)._id) {
    tasks.push(
      AuthToken.deleteMany({ householdId: (household as any)._id, type: "household-invite" })
    );
  }
  await Promise.all(tasks);
  await Household.deleteOne({ _id: (household as any)._id });
}

async function detachUserFromHousehold(user: typeof User.prototype) {
  const householdId = String((user as any).householdId || "");
  if (!householdId) return;
  const household = await Household.findOne({ householdId });
  if (!household) {
    await cleanupHouseholdArtifactsById(householdId);
    return;
  }

  const members = Array.isArray((household as any).members) ? (household as any).members : [];
  const memberIndex = members.findIndex(
    (member: any) => String(member.userId) === String((user as any)._id)
  );
  if (memberIndex === -1) return;

  const [removed] = members.splice(memberIndex, 1);
  const creatorId = String((household as any).creatorUserId || "");
  if (creatorId && String(removed?.userId || "") === creatorId) {
    const nextOwner = members[0];
    if (nextOwner) {
      (household as any).creatorUserId = nextOwner.userId;
      nextOwner.permissions = cloneFullPermissions();
    } else {
      (household as any).creatorUserId = undefined;
    }
  }

  if (members.length === 0) {
    await cleanupHouseholdArtifacts(household);
    return;
  }

  household.markModified("members");
  await household.save();
}

type PermissionCheckResult =
  | {
      ok: true;
      user: typeof User.prototype;
      household: typeof Household.prototype;
      permissions: PermissionFlags;
    }
  | { ok: false; status: number; error: string };

async function ensureHouseholdPermission(
  req: Request,
  householdId: string,
  permission?: PermissionKey
): Promise<PermissionCheckResult> {
  const token = extractUserToken(req);
  if (!token) return { ok: false, status: 401, error: "user token required" };
  const user = await loadUserByToken(token);
  if (!user) return { ok: false, status: 404, error: "user not found" };
  const id = String(householdId || "").trim();
  if (!id) return { ok: false, status: 400, error: "householdId required" };
  const household = await Household.findOne({ householdId: id });
  if (!household) return { ok: false, status: 404, error: "household not found" };

  const members = Array.isArray((household as any).members) ? (household as any).members : [];
  const member = members.find(
    (entry: any) => String(entry.userId) === String((user as any)._id)
  );
  if (!member) return { ok: false, status: 403, error: "not a member of this household" };

  const perms = clonePermissions(member.permissions);
  if (permission && !perms[permission]) {
    return { ok: false, status: 403, error: "permission denied" };
  }

  return { ok: true, user, household, permissions: perms };
}

async function ensureHouseholdDocForUser(
  user: typeof User.prototype,
  session?: ClientSession
) {
  let householdId = (user as any).householdId;
  if (!householdId) {
    householdId = generateHouseholdId();
    (user as any).householdId = householdId;
    if (typeof (user as any).markModified === "function") {
      (user as any).markModified("householdId");
    }
    await (user as any).save({ session });
  }

  let household = await Household.findOne({ householdId }).session(session ?? null);

  if (!household) {
    const [created] = await Household.create(
      [
        {
          householdId,
          name: `${(user as any).name || "Household"}`,
          creatorUserId: (user as any)._id,
          createdAt: new Date(),
          members: [
            {
              userId: (user as any)._id,
              permissions: cloneFullPermissions(),
              joinedAt: new Date(),
            },
          ],
        },
      ],
      { session }
    );
    return created;
  }

  let mutated = false;
  const userIdStr = String((user as any)._id);
  if (!(household as any).creatorUserId) {
    (household as any).creatorUserId = (user as any)._id;
    mutated = true;
  }
  const creatorIdStr = String((household as any).creatorUserId || "");
  const isCreator = creatorIdStr === userIdStr;

  const members = Array.isArray((household as any).members) ? (household as any).members : [];

  for (const member of members as any[]) {
    const legacyRole = (member as any).role;
    if (!member.permissions) {
      member.permissions =
        legacyRole === "owner" || legacyRole === "admin"
          ? cloneFullPermissions()
          : cloneDefaultMemberPermissions();
      mutated = true;
    } else {
      member.permissions = clonePermissions(member.permissions);
    }
    if ((member as any).role !== undefined) {
      delete (member as any).role;
      mutated = true;
    }
    if (!member.joinedAt) {
      member.joinedAt = new Date();
      mutated = true;
    }
  }

  const existingMember = members.find((m: any) => String(m.userId) === userIdStr);
  if (!existingMember) {
    members.push({
      userId: (user as any)._id,
      permissions: isCreator ? cloneFullPermissions() : cloneDefaultMemberPermissions(),
      joinedAt: new Date(),
    });
    mutated = true;
  } else {
    const permsSource = existingMember.permissions;
    const normalized = isCreator
      ? cloneFullPermissions()
      : permsSource
      ? clonePermissions(permsSource)
      : cloneDefaultMemberPermissions();
    const before = existingMember.permissions || {};
    if (
      before.canScan !== normalized.canScan ||
      before.canEdit !== normalized.canEdit ||
      before.canAddManual !== normalized.canAddManual
    ) {
      mutated = true;
    }
    existingMember.permissions = normalized;
  }

  if (mutated) {
    household.markModified("members");
    await household.save({ session });
  }

  return household;
}

async function buildHouseholdPayload(householdDoc: any) {
  const plain = householdDoc?.toObject ? householdDoc.toObject() : householdDoc;
  if (!plain) return { household: null, members: [] };
  const memberIds: string[] = (plain.members || [])
    .map((member: any) => member?.userId)
    .filter((id: unknown): id is string | mongoose.Types.ObjectId => !!id)
    .map((id: string | mongoose.Types.ObjectId) =>
      typeof id === "string" ? id : id.toHexString()
    );
  const uniqueMemberIds: string[] = [...new Set(memberIds)];
  const validObjectIds = uniqueMemberIds
    .filter((id) => OBJECT_ID_RE.test(id))
    .map((id) => new mongoose.Types.ObjectId(id));
  const profiles = validObjectIds.length
    ? await User.find({ _id: { $in: validObjectIds } }).select("name email userId")
    : [];
  const profileMap = new Map(
    profiles.map((profile: any) => [String(profile._id), profile])
  );

  const members = (plain.members || []).map((member: any) => {
    const key = String(member.userId);
    const profile = profileMap.get(key);
    return {
      userMongoId: key,
      appUserId: profile?.userId ?? null,
      name: profile?.name ?? null,
      email: profile?.email ?? null,
      permissions: clonePermissions(member.permissions),
      joinedAt: member.joinedAt,
      isCreator: key === String(plain.creatorUserId || ""),
    };
  });

  let appliances: string[] = [];
  let applianceOther: string | null = null;
  if (typeof plain?.householdId === "string" && plain.householdId.trim()) {
    const settings = await HouseholdSettings.findOne({ householdId: plain.householdId }).lean();
    if (settings) {
      const applianceValues = Array.isArray((settings as any).appliances)
        ? (settings as any).appliances
        : [];
      const partition = partitionOptions(applianceValues, APPLIANCE_LOOKUP);
      appliances = partition.known;
      applianceOther = partition.extras.length ? partition.extras.join(", ") : null;
    }
  }

  return {
    household: {
      id: plain._id ? String(plain._id) : null,
      householdId: plain.householdId,
      name: plain.name,
      creatorUserId: plain.creatorUserId ? String(plain.creatorUserId) : null,
      createdAt: plain.createdAt,
      memberCount: members.length,
      appliances,
      applianceOther,
    },
    members,
  };
}


/* ===================== Bootstrap household/settings ===================== */
async function bootstrapHouseholdForUser(
  user: typeof User.prototype,
  session?: ClientSession
) {
  await ensureHouseholdDocForUser(user, session);
  const householdId = (user as any).householdId;
  const tz = (user as any).timezone ?? process.env.DEFAULT_TZ ?? "UTC";

  // Create HouseholdSettings if missing; seed defaults
  await HouseholdSettings.updateOne(
    { householdId },
    {
      $setOnInsert: {
        householdId,
        categories: DEFAULT_CATEGORIES,
        timezone: tz,
        reminderDefaults: { leadDays: 7, cadence: "once" },
        notify: { email: true, push: true },
      },
    },
    { upsert: true, session }
  );
}

/* ===================== AUTH ===================== */

// Register (hash + email code via AuthToken)
app.post("/auth/register", async (req, res) => {
  try {
    const { name, email, password } = normalizeRegisterBody(req.body);

    const errs: string[] = [];
    if (!name) errs.push("name required");
    if (!EMAIL_RE.test(email)) errs.push("invalid email");
    if (!PASSWORD_RE.test(password))
      errs.push("password must be \u22658 chars, include \u22651 uppercase, and \u22651 number or symbol");
    if (errs.length) return res.status(400).json({ error: errs.join(", ") });

    const exists = await User.findOne({ email }).lean();
    if (exists) return res.status(409).json({ error: "email already registered" });

    const user = await User.create({
      name,
      email,
      password, // hashed in pre-save
      emailVerified: false,
    });

    // bootstrap household + settings for this user
    await bootstrapHouseholdForUser(user);

    // create email-verify token (hashed + TTL)
    const code = genCode5();
    await AuthToken.findOneAndUpdate(
      { userId: (user as any)._id, type: "email-verify" },
      {
        $set: {
          tokenHash: sha256(code),
          expiresAt: new Date(Date.now() + FIFTEEN_MIN),
          createdAt: new Date(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    try {
      await sendVerificationEmail(email, (user as any).name, code);
    } catch (e) {
      console.error("send mail error:", e);
    }

    res.status(201).json({ ok: true, user: (user as any).toJSON(), message: "verification code sent" });
  } catch (err) {
    console.error("register error", err);
    res.status(500).json({ error: "internal error" });
  }
});

// Login (requires verified)
app.post("/auth/login", async (req, res) => {
  try {
    const { email, password } = normalizeLoginBody(req.body);
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "invalid email" });
    if (!password) return res.status(400).json({ error: "password required" });

    const user =
      (await (User as any).findByEmailWithPassword?.(email)) ??
      (await User.findOne({ email }).select("+password"));

    if (!user) return res.status(401).json({ error: "invalid credentials" });

    const ok = await (user as any).comparePassword(password);
    if (!ok) return res.status(401).json({ error: "invalid credentials" });

    if (!(user as any).emailVerified) {
      return res.status(403).json({ error: "email not verified", needsVerification: true });
    }

    const fresh = await User.findById((user as any)._id).lean();
    const payload =
      fresh ??
      ((user as any)?.toJSON?.() ?? {
        _id: (user as any)?._id,
        name: (user as any)?.name,
        email: (user as any)?.email,
        userId: (user as any)?.userId,
        householdId: (user as any)?.householdId,
      });

    res.json({ ok: true, user: payload });
  } catch (err) {
    console.error("login error", err);
    res.status(500).json({ error: "internal error" });
  }
});

// Verify email (check AuthToken)
app.post("/auth/verify", async (req, res) => {
  try {
    const { email, code } = normalizeVerifyBody(req.body);
    if (!EMAIL_RE.test(email) || !/^\d{5}$/.test(code)) {
      return res.status(400).json({ error: "invalid payload" });
    }

    const user = await User.findOne({ email });
    if (!user) return res.status(400).json({ error: "invalid verification request" });
    if ((user as any).emailVerified)
      return res.json({ ok: true, user: (user as any).toJSON(), message: "already verified" });

    const tok = await AuthToken.findOne({ userId: (user as any)._id, type: "email-verify" }).select("+tokenHash");
    if (!tok || tok.expiresAt.getTime() < Date.now() || (tok as any).tokenHash !== sha256(code)) {
      return res.status(400).json({ error: "invalid or expired code" });
    }

    (user as any).emailVerified = true;
    (user as any).emailVerifiedAt = new Date();
    await (user as any).save();
    await AuthToken.deleteOne({ _id: (tok as any)._id });

    const refreshed = await User.findById((user as any)._id).lean();
    const payload =
      refreshed ??
      ((user as any)?.toJSON?.() ?? {
        _id: (user as any)?._id,
        name: (user as any)?.name,
        email: (user as any)?.email,
        userId: (user as any)?.userId,
        householdId: (user as any)?.householdId,
      });

    res.json({ ok: true, user: payload });
  } catch (err) {
    console.error("verify error", err);
    res.status(500).json({ error: "internal error" });
  }
});

// Resend verification (always 200)
app.post("/auth/resend-verification", async (req, res) => {
  try {
    const { email } = normalizeLoginBody(req.body);
    if (!EMAIL_RE.test(email)) return res.status(200).json({ ok: true, message: "If an account exists, an email was sent." });

    const user = await User.findOne({ email });
    if (!user) return res.status(200).json({ ok: true, message: "If an account exists, an email was sent." });
    if ((user as any).emailVerified) return res.status(200).json({ ok: true, message: "Already verified." });

    const code = genCode5();
    await AuthToken.findOneAndUpdate(
      { userId: (user as any)._id, type: "email-verify" },
      {
        $set: {
          tokenHash: sha256(code),
          expiresAt: new Date(Date.now() + FIFTEEN_MIN),
          createdAt: new Date(),
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    try {
      await sendVerificationEmail(email, (user as any).name, code);
    } catch (e) {
      console.error("send mail error:", e);
    }

    res.json({ ok: true, message: "verification code sent" });
  } catch (err) {
    console.error("resend error", err);
    res.status(200).json({ ok: true, message: "If an account exists, an email was sent." });
  }
});

/* ===== Forgot / Reset password via AuthToken ===== */

// Request reset (always 200; no user enumeration)
app.post("/auth/forgot", async (req, res) => {
  try {
    const { email } = normalizeLoginBody(req.body);
    if (!EMAIL_RE.test(email)) return res.status(200).json({ ok: true, message: "If an account exists, an email was sent." });

    const user = await User.findOne({ email });
    if (user) {
      const code = genCode6(); // 6-digit for reset
      await AuthToken.findOneAndUpdate(
        { userId: (user as any)._id, type: "password-reset" },
        {
          $set: {
            tokenHash: sha256(code),
            expiresAt: new Date(Date.now() + FIFTEEN_MIN),
            createdAt: new Date(),
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );
      try {
        await sendPasswordResetEmail(email, (user as any).name, code);
      } catch (e) {
        console.error("send mail error:", e);
      }
    }

    res.json({ ok: true, message: "If an account exists, an email was sent." });
  } catch (err) {
    console.error("forgot error", err);
    res.status(200).json({ ok: true, message: "If an account exists, an email was sent." });
  }
});

// Complete reset
app.post("/auth/reset", async (req, res) => {
  try {
    const { email, code, newPassword } = normalizeResetBody(req.body);
    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "invalid email" });
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: "invalid code" });
    if (!PASSWORD_RE.test(newPassword))
      return res
        .status(400)
        .json({ error: "password must be \u22658 chars, include \u22651 uppercase, and \u22651 number or symbol" });

    // select password so pre-save hook can rehash on set
    const user = await User.findOne({ email }).select("+password");
    if (!user) return res.status(400).json({ error: "invalid or expired code" });

    const tok = await AuthToken.findOne({ userId: (user as any)._id, type: "password-reset" }).select("+tokenHash");
    if (!tok || tok.expiresAt.getTime() < Date.now() || (tok as any).tokenHash !== sha256(code)) {
      return res.status(400).json({ error: "invalid or expired code" });
    }

    (user as any).password = newPassword; // pre-save will hash
    await (user as any).save();
    await AuthToken.deleteOne({ _id: (tok as any)._id });

res.json({ ok: true, message: "password updated" });
  } catch (err) {
    console.error("reset error", err);
    res.status(500).json({ error: "internal error" });
  }
});

/* ===================== User Preferences ===================== */

app.get("/api/me/preferences", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    if (!token) return res.status(401).json({ error: "user token required" });

    const user = await loadUserByToken(token);
    if (!user) return res.status(404).json({ error: "user not found" });

    const payload = buildPreferencesPayload(user);
    return res.json({ ok: true, ...payload });
  } catch (err) {
    console.error("me/preferences GET error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.patch("/api/me/preferences", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    if (!token) return res.status(401).json({ error: "user token required" });

    const user = await loadUserByToken(token);
    if (!user) return res.status(404).json({ error: "user not found" });

    const body = (req.body ?? {}) as PreferencesPatchBody;
    let changed = false;

    if (Object.prototype.hasOwnProperty.call(body, "notificationsEnabled")) {
      const value = body.notificationsEnabled;
      if (typeof value !== "boolean") {
        return res.status(400).json({ error: "notificationsEnabled must be boolean" });
      }
      if ((user as any).notificationsEnabled !== value) {
        (user as any).notificationsEnabled = value;
        changed = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(body, "reminderDefaults")) {
      const rawDefaults = body.reminderDefaults;
      if (!rawDefaults || typeof rawDefaults !== "object") {
        return res.status(400).json({ error: "reminderDefaults must be an object" });
      }

      const hasLeadDays = Object.prototype.hasOwnProperty.call(rawDefaults, "leadDays");
      const hasCadence = Object.prototype.hasOwnProperty.call(rawDefaults, "cadence");
      if (!hasLeadDays && !hasCadence) {
        return res.status(400).json({ error: "reminderDefaults must include leadDays or cadence" });
      }

      const currentDefaults = getUserReminderDefaults(user);
      const currentStored = (user as any).reminderDefaults;
      const nextDefaults: ReminderDefaults = { ...currentDefaults };
      let mutated = false;

      if (hasLeadDays) {
        const normalizedLead = normalizeReminderLeadDays((rawDefaults as any).leadDays);
        if (!isValidReminderLeadDays(normalizedLead)) {
          return res.status(400).json({ error: "leadDays must be one of 0, 1, 3, 7, 14, 21, 28" });
        }
        const storedLead =
          currentStored && typeof currentStored === "object" ? (currentStored as any).leadDays : undefined;
        if (storedLead !== normalizedLead) {
          mutated = true;
        }
        nextDefaults.leadDays = normalizedLead;
      }

      if (hasCadence) {
        const rawCadence = (rawDefaults as any).cadence;
        if (typeof rawCadence !== "string" || !REMINDER_CADENCE_VALUES.includes(rawCadence as ReminderCadence)) {
          return res.status(400).json({ error: "cadence must be one of once, daily, every2, every3" });
        }
        const storedCadence =
          currentStored && typeof currentStored === "object" ? (currentStored as any).cadence : undefined;
        if (storedCadence !== rawCadence) {
          mutated = true;
        }
        nextDefaults.cadence = rawCadence as ReminderCadence;
      }

      if (mutated || !currentStored || typeof currentStored !== "object") {
        (user as any).reminderDefaults = nextDefaults;
        if (typeof (user as any).markModified === "function") {
          (user as any).markModified("reminderDefaults");
        }
        changed = true;
      }
    }

    if (changed) {
      await (user as any).save();
    }

    const fresh = changed ? await User.findById((user as any)._id).lean() : null;
    const source = fresh ?? user;
    const payload = buildPreferencesPayload(source);
    return res.json({ ok: true, ...payload });
  } catch (err) {
    console.error("me/preferences PATCH error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

/* ===================== Household API ===================== */

app.get("/api/household/me", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    const fallbackEmail = normalizeEmail(req.query.email);
    const user =
      (await loadUserByToken(token)) ||
      (EMAIL_RE.test(fallbackEmail) ? await User.findOne({ email: fallbackEmail }) : null);
    if (!user) return res.status(404).json({ error: "user not found" });

    const householdDoc = await ensureHouseholdDocForUser(user);
    const payload = await buildHouseholdPayload(householdDoc);

    return res.json({ ok: true, household: payload.household, members: payload.members });
  } catch (err) {
    console.error("household/me error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.get("/api/household/members", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    const user = await loadUserByToken(token);
    if (!user) return res.status(404).json({ error: "user not found" });

    const householdDoc = await ensureHouseholdDocForUser(user);
    const payload = await buildHouseholdPayload(householdDoc);

    return res.json({
      ok: true,
      householdName: payload.household?.name ?? null,
      creatorUserId: payload.household?.creatorUserId ?? null,
      members: payload.members,
    });
  } catch (err) {
    console.error("household/members error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/household/invite", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    const user = await loadUserByToken(token);
    if (!user) return res.status(404).json({ error: "user not found" });

    const targetEmail = normalizeEmail((req.body as any)?.email);
    if (!EMAIL_RE.test(targetEmail)) return res.status(400).json({ error: "invalid email" });

    const householdDoc = await ensureHouseholdDocForUser(user);
    const creatorId = String((householdDoc as any).creatorUserId || "");
    if (creatorId !== String((user as any)._id)) {
      return res.status(403).json({ error: "only creator can invite" });
    }

    const memberCount = Array.isArray((householdDoc as any).members)
      ? (householdDoc as any).members.length
      : 0;
    if (memberCount >= MAX_HOUSEHOLD_MEMBERS) {
      return res.status(400).json({ error: "household already at capacity" });
    }

    const code = genCode6();
    const expiresAt = new Date(Date.now() + FIFTEEN_MIN);

    await AuthToken.findOneAndUpdate(
      { type: "household-invite", householdId: (householdDoc as any)._id, invitedEmail: targetEmail },
      {
        $set: {
          userId: (user as any)._id,
          tokenHash: sha256(code),
          expiresAt,
          createdAt: new Date(),
          householdId: (householdDoc as any)._id,
          invitedEmail: targetEmail,
        },
      },
      { upsert: true, new: true, setDefaultsOnInsert: true }
    );

    try {
      await sendHouseholdInviteEmail({
        toEmail: targetEmail,
        creatorName: (user as any).name,
        householdName: (householdDoc as any).name || `${(user as any).name || "Your"} household`,
        code,
        expiresMinutes: 15,
      });
    } catch (emailErr) {
      console.error("invite email error", emailErr);
    }

    return res.json({ ok: true });
  } catch (err) {
    console.error("household/invite error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/household/join", async (req: Request, res: Response) => {
  try {
    const body = (req.body ?? {}) as { email?: string; code?: string };
    const email = normalizeEmail(body.email);
    const code = String(body.code || "").trim();

    if (!EMAIL_RE.test(email)) return res.status(400).json({ error: "invalid email" });
    if (!/^\d{6}$/.test(code)) return res.status(400).json({ error: "invalid code" });

    const existingUser =
      (await loadUserByToken(extractUserToken(req))) || (await User.findOne({ email }));
    if (!existingUser) return res.status(404).json({ error: "user not found" });
    if (String((existingUser as any).email || "").toLowerCase() !== email) {
      return res.status(400).json({ error: "email mismatch" });
    }

    const previousHouseholdId = String((existingUser as any).householdId || "");

    const tok = await AuthToken.findOne({
      type: "household-invite",
      invitedEmail: email,
    }).select("+tokenHash");

    if (!tok || tok.expiresAt.getTime() < Date.now()) {
      return res.status(400).json({ error: "invalid or expired invite" });
    }
    if (!(tok as any).verify?.(code) && (tok as any).tokenHash !== sha256(code)) {
      return res.status(400).json({ error: "invalid or expired invite" });
    }

    const household = tok.householdId
      ? await Household.findById(tok.householdId)
      : null;
    if (!household) {
      await AuthToken.deleteOne({ _id: (tok as any)._id });
      return res.status(404).json({ error: "household not found" });
    }

    if ((household.members || []).length >= MAX_HOUSEHOLD_MEMBERS) {
      return res.status(400).json({ error: "household already at capacity" });
    }

    if (
      previousHouseholdId &&
      previousHouseholdId !== String((household as any).householdId || "")
    ) {
      await detachUserFromHousehold(existingUser);
    }

    const memberIdStr = String((existingUser as any)._id);
    const alreadyMember = (household.members || []).some(
      (member: any) => String(member.userId) === memberIdStr
    );
    if (!alreadyMember) {
      household.members.push({
        userId: (existingUser as any)._id,
        permissions: cloneDefaultMemberPermissions(),
        joinedAt: new Date(),
      });
      household.markModified("members");
      await household.save();
    }

    await User.updateOne(
      { _id: (existingUser as any)._id },
      { $set: { householdId: (household as any).householdId } }
    );
    (existingUser as any).householdId = (household as any).householdId;
    await AuthToken.deleteOne({ _id: (tok as any)._id });

    const payload = await buildHouseholdPayload(household);
    return res.json({ ok: true, household: payload.household, members: payload.members });
  } catch (err) {
    console.error("household/join error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.post("/api/household/leave", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    const user = await loadUserByToken(token);
    if (!user) return res.status(404).json({ error: "user not found" });

    const previousHouseholdId = String((user as any).householdId || "");
    if (previousHouseholdId) {
      await detachUserFromHousehold(user);
    }

    const newHouseholdId = generateHouseholdId();
    await User.updateOne(
      { _id: (user as any)._id },
      { $set: { householdId: newHouseholdId } }
    );

    const refreshed = await User.findById((user as any)._id);
    if (!refreshed) return res.status(500).json({ error: "unable to refresh user" });

    await ensureHouseholdDocForUser(refreshed);
    const nextHouseholdDoc = await Household.findOne({ householdId: (refreshed as any).householdId });
    const payload = await buildHouseholdPayload(nextHouseholdDoc);

    return res.json({
      ok: true,
      household: payload.household,
      members: payload.members,
    });
  } catch (err) {
    console.error("household/leave error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.delete("/api/account", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    if (!token) return res.status(401).json({ error: "user token required" });

    const user = await loadUserByToken(token);
    if (!user) return res.status(404).json({ error: "user not found" });

    const userObjectId = (user as any)._id;
    const userIdStr = String(userObjectId);
    const userEmail = String((user as any).email || "").trim().toLowerCase();
    const userHouseholdId = String((user as any).householdId || "");

    const households = await Household.find({ "members.userId": userObjectId });
    const deletedHouseholdIds: string[] = [];
    const detachedHouseholdIds: string[] = [];

    for (const household of households) {
      const members = Array.isArray((household as any).members)
        ? [...(household as any).members]
        : [];
      const nextMembers = members.filter(
        (member: any) => String(member.userId) !== userIdStr
      );
      if (nextMembers.length === members.length) continue;

      const householdId = String((household as any).householdId || "");

      if (nextMembers.length === 0) {
        await cleanupHouseholdArtifacts(household);
        deletedHouseholdIds.push(householdId);
        continue;
      }

      (household as any).members = nextMembers;

      const creatorId = String((household as any).creatorUserId || "");
      if (creatorId === userIdStr) {
        const nextOwner = nextMembers[0];
        if (nextOwner) {
          (household as any).creatorUserId = nextOwner.userId;
          nextOwner.permissions = cloneFullPermissions();
        } else {
          (household as any).creatorUserId = undefined;
        }
      }

      household.markModified("members");
      await household.save();
      detachedHouseholdIds.push(householdId);
    }

    if (
      userHouseholdId &&
      !deletedHouseholdIds.includes(userHouseholdId) &&
      !detachedHouseholdIds.includes(userHouseholdId)
    ) {
      await cleanupHouseholdArtifactsById(userHouseholdId);
      deletedHouseholdIds.push(userHouseholdId);
    }

    const cleanupTasks: Promise<unknown>[] = [
      AuthToken.deleteMany({ userId: userObjectId }).exec(),
      Recipe.deleteMany({ savedByUserId: userObjectId }).exec(),
      InventoryItem.updateMany(
        { addedByUserId: userObjectId },
        { $set: { addedByUserId: null } }
      ).exec(),
    ];
    if (userEmail) {
      cleanupTasks.push(AuthToken.deleteMany({ invitedEmail: userEmail }).exec());
    }
    await Promise.all(cleanupTasks);

    await User.deleteOne({ _id: userObjectId });

    return res.json({
      ok: true,
      deletedHouseholdIds,
      detachedHouseholdIds,
    });
  } catch (err) {
    console.error("account/delete error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.patch("/api/account/name", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    if (!token) return res.status(401).json({ error: "user token required" });

    const user = await loadUserByToken(token);
    if (!user) return res.status(404).json({ error: "user not found" });

    const body = (req.body ?? {}) as { name?: string };
    const rawName = typeof body.name === "string" ? body.name.trim() : "";
    if (!rawName) return res.status(400).json({ error: "name required" });
    const MAX_NAME_LENGTH = 80;
    const nextName = rawName.slice(0, MAX_NAME_LENGTH);

    await User.updateOne({ _id: (user as any)._id }, { $set: { name: nextName } });
    const refreshed = await User.findById((user as any)._id).select("name email userId householdId");

    return res.json({
      ok: true,
      user: {
        _id: refreshed?._id ? String(refreshed._id) : null,
        userId: refreshed?.userId ?? null,
        email: refreshed?.email ?? null,
        name: refreshed?.name ?? nextName,
        householdId: refreshed?.householdId ?? null,
      },
    });
  } catch (err) {
    console.error("account/name error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.patch("/api/household/permissions", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    const actor = await loadUserByToken(token);
    if (!actor) return res.status(404).json({ error: "user not found" });

    const body = (req.body ?? {}) as {
      targetUserId?: string;
      canScan?: boolean;
      canEdit?: boolean;
      canAddManual?: boolean;
    };

    const targetToken = String(body.targetUserId || "").trim();
    if (!targetToken) return res.status(400).json({ error: "targetUserId required" });

    const updates: Partial<PermissionFlags> = {};
    if (typeof body.canScan === "boolean") updates.canScan = body.canScan;
    if (typeof body.canEdit === "boolean") updates.canEdit = body.canEdit;
    if (typeof body.canAddManual === "boolean") updates.canAddManual = body.canAddManual;
    if (!Object.keys(updates).length) return res.status(400).json({ error: "no permission changes provided" });

    const householdDoc = await ensureHouseholdDocForUser(actor);
    const creatorId = String((householdDoc as any).creatorUserId || "");
    if (creatorId !== String((actor as any)._id)) {
      return res.status(403).json({ error: "only creator can update permissions" });
    }

    let targetObjectId: mongoose.Types.ObjectId | null = null;
    if (OBJECT_ID_RE.test(targetToken)) {
      targetObjectId = new mongoose.Types.ObjectId(targetToken);
    } else if (targetToken.startsWith("usr_")) {
      const targetUser = await User.findOne({ userId: targetToken }).select("_id");
      if (!targetUser) return res.status(404).json({ error: "target user not found" });
      targetObjectId = (targetUser as any)._id;
    } else {
      return res.status(400).json({ error: "invalid targetUserId" });
    }

    const members = Array.isArray((householdDoc as any).members) ? (householdDoc as any).members : [];
    const match = members.find((member: any) => String(member.userId) === String(targetObjectId));
    if (!match) return res.status(404).json({ error: "member not found" });

    match.permissions = {
      ...clonePermissions(match.permissions),
      ...updates,
    };

    householdDoc.markModified("members");
    await householdDoc.save();

    const payload = await buildHouseholdPayload(householdDoc);
    return res.json({ ok: true, household: payload.household, members: payload.members });
  } catch (err) {
    console.error("household/permissions error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.delete("/api/household/member/:userId", async (req: Request, res: Response) => {
  try {
    const token = extractUserToken(req);
    const actor = await loadUserByToken(token);
    if (!actor) return res.status(404).json({ error: "user not found" });

    const householdDoc = await ensureHouseholdDocForUser(actor);
    const creatorId = String((householdDoc as any).creatorUserId || "");
    if (creatorId !== String((actor as any)._id)) {
      return res.status(403).json({ error: "only creator can remove members" });
    }

    const targetToken = String(req.params.userId || "").trim();
    if (!targetToken) return res.status(400).json({ error: "userId required" });

    let targetObjectId: mongoose.Types.ObjectId | null = null;
    if (OBJECT_ID_RE.test(targetToken)) {
      targetObjectId = new mongoose.Types.ObjectId(targetToken);
    } else if (targetToken.startsWith("usr_")) {
      const targetUser = await User.findOne({ userId: targetToken }).select("_id");
      if (!targetUser) return res.status(404).json({ error: "member not found" });
      targetObjectId = (targetUser as any)._id;
    } else {
      return res.status(400).json({ error: "invalid userId" });
    }

    const members = Array.isArray((householdDoc as any).members) ? (householdDoc as any).members : [];
    const memberIndex = members.findIndex(
      (member: any) => String(member.userId) === String(targetObjectId)
    );
    if (memberIndex === -1) return res.status(404).json({ error: "member not found" });

    const isSelfRemoval = String(targetObjectId) === String((actor as any)._id);
    if (isSelfRemoval && members.length <= 1) {
      return res.status(400).json({ error: "cannot remove the only member" });
    }

    const [removed] = members.splice(memberIndex, 1);

    if (String(removed?.userId || "") === creatorId) {
      const nextOwner = members[0];
      if (nextOwner) {
        (householdDoc as any).creatorUserId = nextOwner.userId;
        nextOwner.permissions = cloneFullPermissions();
      } else {
        (householdDoc as any).creatorUserId = undefined;
      }
    }

    householdDoc.markModified("members");
    await householdDoc.save();

    if (removed?.userId) {
      await User.updateOne({ _id: removed.userId }, { $set: { householdId: null } });
    }

    const payload = await buildHouseholdPayload(householdDoc);
    return res.json({ ok: true, household: payload.household, members: payload.members });
  } catch (err) {
    console.error("household/remove member error", err);
    return res.status(500).json({ error: "internal error" });
  }
});

/* ===================== Inventory bulk upload ===================== */

type BulkUploadBody = {
  householdId: string;
  addedByUserId?: string;
  // NEW: let client overwrite categories
  categoriesOverride?: string[];
  items: Array<{
    barcode: string;
    product?: {
      name?: string;
      brand?: string;
      image?: string | null;
      servingSizeText?: string;
      hasServingData: boolean;
      servingsCount?: number | null;
      per100g?: any;
      perServing?: any;
      source?: "OFF" | "USDA" | "manual";
    };
    item: {
      quantity: number;
      expiryDates: (string | null)[];
      category?: string | null;
      rememberCategory?: boolean;
      reminderLeadDays?: number | null;
      reminderCadence?: "once" | "daily" | "every2" | "every3";
      addedVia?: "scanner" | "manual";
    };
  }>;
};

type ProductPayload = NonNullable<BulkUploadBody["items"][number]["product"]>;

const normISO = (s: string | null | undefined) => {
  if (!s) return null;
  const d = new Date(s);
  return Number.isNaN(d.getTime()) ? null : d;
};

type BulkUploadResultItem = {
  barcode: string;
  beforeQty: number;
  addedQty: number;
  afterQty: number;
  categoryApplied?: string | null;
};

type BulkUploadFormattedError = {
  status: number;
  message: string;
  code: string;
  details?: string[];
};

function formatBulkUploadError(err: any): BulkUploadFormattedError {
  if (!err) {
    return {
      status: 500,
      code: "bulk_upload_failed",
      message: "Unexpected error while processing inventory upload",
    };
  }

  if (err?.name === "ValidationError") {
    const detailMessages = Object.values(err.errors ?? {})
      .map((entry: any) => entry?.message)
      .filter((msg): msg is string => typeof msg === "string" && !!msg.trim());
    return {
      status: 400,
      code: "inventory_validation_failed",
      message: detailMessages[0] || err.message || "Validation failed",
      details: detailMessages.length ? detailMessages : undefined,
    };
  }

  if (err?.name === "MongoServerError" && err?.code === 11000) {
    const fields = Object.keys(err?.keyPattern ?? {});
    const target = fields.length ? fields.join(", ") : "record";
    return {
      status: 409,
      code: "duplicate_key",
      message: `Duplicate ${target} entry detected while saving inventory`,
    };
  }

  if (err?.name === "CastError") {
    return {
      status: 400,
      code: "invalid_identifier",
      message: err.message || "Invalid identifier supplied in inventory payload",
    };
  }

  if (typeof err?.status === "number" && err?.error) {
    return {
      status: err.status,
      code: err.code || err.name || "bulk_upload_failed",
      message:
        typeof err.error === "string"
          ? err.error
          : err.message || "Inventory upload failed",
    };
  }

  return {
    status: 500,
    code: err?.code || err?.name || "bulk_upload_failed",
    message:
      err?.message ||
      "Unexpected error while processing inventory upload. Please try again.",
  };
}

app.post("/inventory/bulk-upload", async (req, res) => {
  try {
    const b = req.body as BulkUploadBody;
    if (!b?.householdId || !Array.isArray(b.items) || b.items.length === 0) {
      return res.status(400).json({ error: "invalid payload" });
    }
    const householdId = String(b.householdId || "").trim();
    const permCheck = await ensureHouseholdPermission(req, householdId, "canScan");
    if (!permCheck.ok) {
      return res.status(permCheck.status).json({ error: permCheck.error });
    }

    const results: BulkUploadResultItem[] = [];

    for (const row of b.items) {
      const barcode = normalizeBarcode(row.barcode);
      if (!barcode) continue;
      const rowAddedVia =
        row.item && row.item.addedVia === "manual" ? "manual" : "scanner";

      // ---- 1) Upsert Product by barcode
      const p: Partial<ProductPayload> = row.product ?? {};
      const setDoc: any = { lastVerifiedAt: new Date() };
      if (p.name !== undefined) setDoc.name = p.name;
      if (p.brand !== undefined) setDoc.brand = p.brand;
      if (p.image !== undefined) setDoc.image = p.image;
      if (p.servingSizeText !== undefined) setDoc.servingSizeText = p.servingSizeText;
      if (p.hasServingData !== undefined) setDoc.hasServingData = !!p.hasServingData;
      if (p.per100g) setDoc.per100g = p.per100g;
      if (p.perServing) setDoc.perServing = p.perServing;
      if (p.servingsCount !== undefined) setDoc.servingsCount = p.servingsCount;
      if (p.source !== undefined) setDoc.source = p.source;

      const prod = await Product.findOneAndUpdate(
        { barcodes: barcode },
        { $setOnInsert: { barcodes: [barcode] }, $set: setDoc },
        { upsert: true, new: true, setDefaultsOnInsert: true }
      );

      // ---- 2) ADDITIVE merge into InventoryItem
      const i = row.item;
      const hasReminderLead = Object.prototype.hasOwnProperty.call(i, "reminderLeadDays");
      const hasReminderCadence = Object.prototype.hasOwnProperty.call(i, "reminderCadence");
      const reminderLeadDays = hasReminderLead ? normalizeReminderLeadDays(i.reminderLeadDays) : undefined;
      const reminderCadence = hasReminderCadence ? normalizeReminderCadence(i.reminderCadence) : undefined;
      const addedQty = Math.max(1, Number(i.quantity || 1));
      let dates = (i.expiryDates ?? []).map(normISO);
      if (dates.length > addedQty) dates = dates.slice(0, addedQty); // safety

      const filter = { householdId, productId: (prod as any)._id };

      const existing = await InventoryItem.findOne(filter).select("quantity").lean();
      const beforeQty = existing?.quantity ?? 0;

      const update: any = {
        $inc: { quantity: addedQty },
        $push: { expiryDates: { $each: dates } },
        $setOnInsert: {
          householdId,
          productId: (prod as any)._id,
        },
      };
      update.$set = { ...(update.$set || {}), addedVia: rowAddedVia };

      // Category
      if (Object.prototype.hasOwnProperty.call(i, "category")) {
        update.$set = { ...(update.$set || {}), category: i.category ?? null };
      }
      // Remember flag
      if (Object.prototype.hasOwnProperty.call(i, "rememberCategory")) {
        update.$set = { ...(update.$set || {}), rememberCategory: i.rememberCategory };
      }
      // Reminder fields
      if (hasReminderLead) {
        update.$set = { ...(update.$set || {}), reminderLeadDays: reminderLeadDays ?? null };
      }
      if (hasReminderCadence) {
        update.$set = { ...(update.$set || {}), reminderCadence: reminderCadence ?? "once" };
      }

      const updated = await InventoryItem.findOneAndUpdate(filter, update, {
        upsert: true,
        new: true,
        setDefaultsOnInsert: true,
        runValidators: true,
      }).select("quantity category expiryDates reminderLeadDays reminderCadence nextReminderAt").lean();

      const afterQty = updated?.quantity ?? beforeQty + addedQty;

      if (updated) {
        const leadDaysForSchedule =
          typeof (updated as any).reminderLeadDays === "number" ? (updated as any).reminderLeadDays : null;
        const nextReminderAt = computeNextReminderAtFromDates(
          (updated as any).expiryDates ?? [],
          leadDaysForSchedule
        );
        await InventoryItem.updateOne(
          { _id: (updated as any)._id },
          { $set: { nextReminderAt } }
        );
      }

      // ---- 3) Remember category per barcode
      if (i.category !== undefined && i.category !== null && i.rememberCategory !== false) {
        await BarcodeCategoryMap.updateOne(
          { householdId, barcode },
          { $set: { category: i.category } },
          { upsert: true }
        );
      }

      results.push({
        barcode,
        beforeQty,
        addedQty,
        afterQty,
        categoryApplied: Object.prototype.hasOwnProperty.call(i, "category")
          ? (i.category ?? null)
          : undefined,
      });
    }

    // ---- 4) Overwrite HouseholdSettings.categories if client provided them
    if (Array.isArray(b.categoriesOverride)) {
      const newCats = dedupeCats(b.categoriesOverride, 50);
      await HouseholdSettings.updateOne(
        { householdId },
        { $set: { categories: newCats }, $setOnInsert: { householdId } },
        { upsert: true }
      );
    }

    return res.json({ ok: true, upserted: results.length, results });
  } catch (err: any) {
    console.error("bulk-upload error:", err?.name, err?.message, err?.stack);
    if (err?.errors) {
      console.error("bulk-upload validation details:", Object.values(err.errors).map((e: any) => e.message));
    }
    const formatted = formatBulkUploadError(err);
    return res
      .status(formatted.status)
      .json({
        error: formatted.message,
        code: formatted.code,
        details: formatted.details,
      });
  }
});

/* ===================== Onboarding save ===================== */

type OnboardingActivity = "Sedentary" | "Light" | "Moderate" | "Active" | "Very active";

type OnboardingForm = {
  // step 1
  dietStyles?: string[];
  dietOther?: string;
  allergies?: string[];
  allergyOther?: string;

  // step 2
  skill?: string;
  avoidIngredients?: string;
  appliances?: string[];
  applianceOther?: string;
  nudgesOn?: boolean;
  nudgeLead?: "Same day" | "1 day" | "3 days" | "1 week" | "2 weeks";

  // step 3
  measurement?: "US" | "Metric";
  goal?: string;
  activity?: OnboardingActivity;
  dob?: string; // YYYY-MM-DD (optional)
  age?: string; // numeric string from UI
  heightCm?: string;
  heightFt?: string;
  heightIn?: string;
  weightKg?: string;
  weightLb?: string;
  consent?: "Yes" | "No";
};

const ONBOARDING_DIET_OPTIONS = [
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

const ONBOARDING_ALLERGY_OPTIONS = [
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

const ONBOARDING_APPLIANCE_OPTIONS = [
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

const ONBOARDING_ACTIVITY_OPTIONS: OnboardingActivity[] = [
  "Sedentary",
  "Light",
  "Moderate",
  "Active",
  "Very active",
];

const makeLookup = (options: readonly string[]) =>
  new Map(options.map((opt) => [opt.toLowerCase(), opt]));

const DIET_LOOKUP = makeLookup(ONBOARDING_DIET_OPTIONS);
const ALLERGY_LOOKUP = makeLookup(ONBOARDING_ALLERGY_OPTIONS);
const APPLIANCE_LOOKUP = makeLookup(ONBOARDING_APPLIANCE_OPTIONS);

const ACTIVITY_TO_LEVEL: Record<OnboardingActivity, PhysicalActivityLevel> = {
  Sedentary: "light",
  Light: "light",
  Moderate: "moderate",
  Active: "intense",
  "Very active": "intense",
};

const LEVEL_TO_ACTIVITY: Record<PhysicalActivityLevel, OnboardingActivity> = {
  light: "Light",
  moderate: "Moderate",
  intense: "Active",
};

const NUDGE_LEAD_TO_DAYS: Record<NonNullable<OnboardingForm["nudgeLead"]>, number> = {
  "Same day": 0,
  "1 day": 1,
  "3 days": 3,
  "1 week": 7,
  "2 weeks": 14,
};

const DAYS_TO_NUDGE_LEAD: Record<string, OnboardingForm["nudgeLead"]> = {
  "0": "Same day",
  "1": "1 day",
  "3": "3 days",
  "7": "1 week",
  "14": "2 weeks",
};

const DEFAULT_ONBOARDING_FORM: OnboardingForm = {
  dietStyles: [],
  allergies: [],
  appliances: [],
  measurement: "US",
  nudgesOn: true,
  nudgeLead: "1 week",
};

const ONBOARDING_USER_FIELDS =
  "userId householdId email diet dietStyles dietOther allergies physicalActivity healthGoal age height weight measurementPreference cookingSkill avoidIngredients dateOfBirth nutritionConsent";

const uniqueStrings = (list?: unknown[]): string[] => {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list || []) {
    const str = typeof raw === "string" ? raw.trim() : String(raw ?? "").trim();
    if (!str) continue;
    const key = str.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(str);
  }
  return out;
};

const partitionOptions = (values: unknown[], lookup: Map<string, string>) => {
  const known: string[] = [];
  const extras: string[] = [];
  const seenKnown = new Set<string>();
  const seenExtras = new Set<string>();
  for (const raw of values || []) {
    const str = typeof raw === "string" ? raw.trim() : String(raw ?? "").trim();
    if (!str) continue;
    const canonical = lookup.get(str.toLowerCase());
    if (canonical) {
      if (seenKnown.has(canonical)) continue;
      seenKnown.add(canonical);
      known.push(canonical);
    } else {
      const lower = str.toLowerCase();
      if (seenExtras.has(lower)) continue;
      seenExtras.add(lower);
      extras.push(str);
    }
  }
  return { known, extras };
};

const sanitizeText = (value: unknown, maxLength?: number): string | undefined => {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  return typeof maxLength === "number" ? trimmed.slice(0, maxLength) : trimmed;
};

const isValidDob = (value?: string | null) =>
  typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value.trim());

const formatHeight = (height?: unknown) => {
  const cm = typeof height === "number" ? height : parseFloat(String(height ?? ""));
  if (!cm || !Number.isFinite(cm) || cm <= 0) {
    return { heightCm: undefined, heightFt: undefined, heightIn: undefined };
  }
  const cmRounded = Math.round(cm);
  const totalInches = cm / 2.54;
  let feet = Math.floor(totalInches / 12);
  let inches = Math.round(totalInches - feet * 12);
  if (inches === 12) {
    feet += 1;
    inches = 0;
  }
  return {
    heightCm: String(cmRounded),
    heightFt: feet > 0 ? String(feet) : "0",
    heightIn: String(inches),
  };
};

const formatWeight = (weight?: unknown) => {
  const kg = typeof weight === "number" ? weight : parseFloat(String(weight ?? ""));
  if (!kg || !Number.isFinite(kg) || kg <= 0) {
    return { weightKg: undefined, weightLb: undefined };
  }
  const kgRounded = Math.round(kg);
  const pounds = Math.round(kg / 0.45359237);
  return {
    weightKg: String(kgRounded),
    weightLb: pounds > 0 ? String(pounds) : undefined,
  };
};

async function buildOnboardingFormFromUser(source: any | null): Promise<OnboardingForm> {
  if (!source) return { ...DEFAULT_ONBOARDING_FORM };
  const plain = typeof source?.toObject === "function" ? source.toObject() : source;

  const dietValues =
    Array.isArray(plain?.dietStyles) && plain.dietStyles.length
      ? plain.dietStyles
      : typeof plain?.diet === "string"
        ? plain.diet.split(",")
        : [];
  const dietPartition = partitionOptions(dietValues, DIET_LOOKUP);

  const allergyValues = Array.isArray(plain?.allergies) ? plain.allergies : [];
  const allergyPartition = partitionOptions(allergyValues, ALLERGY_LOOKUP);

  const householdId =
    typeof plain?.householdId === "string" && plain.householdId.trim()
      ? plain.householdId.trim()
      : undefined;

  let appliances: string[] = [];
  let applianceOther: string | undefined;
  let leadDays: number | null = null;

  if (householdId) {
    const hs = await HouseholdSettings.findOne({ householdId }).lean();
    if (hs) {
      const applianceValues = Array.isArray((hs as any).appliances)
        ? (hs as any).appliances
        : [];
      const appliancePartition = partitionOptions(applianceValues, APPLIANCE_LOOKUP);
      appliances = appliancePartition.known;
      applianceOther =
        appliancePartition.extras.length > 0
          ? appliancePartition.extras.join(", ")
          : undefined;
      const leadRaw = (hs as any).reminderDefaults?.leadDays;
      leadDays =
        typeof leadRaw === "number" && Number.isFinite(leadRaw) ? leadRaw : null;
    }
  }

  const nudgesOn = leadDays !== null && leadDays !== undefined;
  const nudgeLead = DAYS_TO_NUDGE_LEAD[String(leadDays ?? 7)] ?? "1 week";

  const measurement =
    plain?.measurementPreference === "Metric" ? "Metric" : "US";

  const physicalLevel = plain?.physicalActivity as PhysicalActivityLevel | undefined;
  const activity =
    physicalLevel && LEVEL_TO_ACTIVITY[physicalLevel] ? LEVEL_TO_ACTIVITY[physicalLevel] : undefined;

  const { heightCm, heightFt, heightIn } = formatHeight(plain?.height);
  const { weightKg, weightLb } = formatWeight(plain?.weight);

  const age =
    typeof plain?.age === "number" && Number.isFinite(plain.age)
      ? String(Math.round(plain.age))
      : undefined;

  return {
    ...DEFAULT_ONBOARDING_FORM,
    dietStyles: dietPartition.known,
    dietOther:
      sanitizeText(plain?.dietOther, 35) ??
      (dietPartition.extras.length ? dietPartition.extras.join(", ") : undefined),
    allergies: allergyPartition.known,
    allergyOther:
      allergyPartition.extras.length > 0
        ? allergyPartition.extras.join(", ")
        : undefined,
    skill: sanitizeText(plain?.cookingSkill),
    avoidIngredients: sanitizeText(plain?.avoidIngredients, 105),
    appliances,
    applianceOther,
    nudgesOn,
    nudgeLead,
    measurement,
    goal: sanitizeText(plain?.healthGoal),
    activity,
    dob: isValidDob(plain?.dateOfBirth) ? plain.dateOfBirth : undefined,
    age,
    heightCm,
    heightFt,
    heightIn,
    weightKg,
    weightLb,
    consent:
      plain?.nutritionConsent === "Yes" || plain?.nutritionConsent === "No"
        ? plain.nutritionConsent
        : undefined,
  };
}

app.get("/onboarding/form", async (req, res) => {
  try {
    const emailParam = normalizeEmail(req.query.email);
    const userIdParam = String(req.query.userId || "").trim();
    const householdParam = String(req.query.householdId || "").trim();

    const candidates: Array<Promise<any>> = [];
    if (EMAIL_RE.test(emailParam)) {
      candidates.push(
        User.findOne({ email: emailParam }).select(ONBOARDING_USER_FIELDS)
      );
    }
    if (userIdParam) {
      if (OBJECT_ID_RE.test(userIdParam)) {
        candidates.push(
          User.findById(userIdParam).select(ONBOARDING_USER_FIELDS)
        );
      } else {
        candidates.push(
          User.findOne({ userId: userIdParam }).select(ONBOARDING_USER_FIELDS)
        );
      }
    }
    if (householdParam) {
      candidates.push(
        User.findOne({ householdId: householdParam })
          .select(ONBOARDING_USER_FIELDS)
      );
    }

    candidates.push(
      (async () => {
        const token = extractUserToken(req);
        if (!token) return null;
        if (OBJECT_ID_RE.test(token)) {
          return User.findById(token).select(ONBOARDING_USER_FIELDS);
        }
        if (token.startsWith("usr_")) {
          return User.findOne({ userId: token }).select(ONBOARDING_USER_FIELDS);
        }
        if (EMAIL_RE.test(token)) {
          return User.findOne({ email: token.toLowerCase() })
            .select(ONBOARDING_USER_FIELDS);
        }
        return null;
      })()
    );

    let user: any = null;
    for (const candidate of candidates) {
      const resolved = await candidate;
      if (resolved) {
        user = resolved;
        break;
      }
    }

    if (!user) {
      return res.json({ ok: true, form: { ...DEFAULT_ONBOARDING_FORM } });
    }

    const form = await buildOnboardingFormFromUser(user);
    return res.json({ ok: true, form });
  } catch (err: any) {
    console.error("onboarding/form error:", err?.message || err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.get("/api/user/me/profile", async (req, res) => {
  try {
    const token = extractUserToken(req);
    const user = await loadUserByToken(token);
    if (!user) return res.status(401).json({ error: "user not found" });

    const plain =
      typeof (user as any).toObject === "function" ? (user as any).toObject() : (user as any);

    const onboarding = await buildOnboardingFormFromUser(user);

    return res.json({
      ok: true,
      user: {
        _id: plain?._id ? String(plain._id) : null,
        userId: plain?.userId ?? null,
        email: plain?.email ?? null,
        name: plain?.name ?? null,
        householdId: plain?.householdId ?? null,
      },
      onboarding,
    });
  } catch (err: any) {
    console.error("user/me/profile error:", err?.message || err);
    return res.status(500).json({ error: "internal error" });
  }
});

app.post("/onboarding/save", async (req, res) => {
  try {
    const { householdId, userId, form } = (req.body ?? {}) as {
      householdId?: string;
      userId?: string;
      form?: OnboardingForm;
    };

    if (!householdId || !userId || !form) {
      return res.status(400).json({ error: "invalid payload" });
    }

    // ---- helpers
    const toList = (s?: string) =>
      (s || "")
        .split(/[;,]/g)
        .map((x) => x.trim())
        .filter(Boolean);

    const toCm = (ft?: string, inch?: string) => {
      const f = Math.max(0, parseInt(ft || "0", 10) || 0);
      const i = Math.max(0, parseInt(inch || "0", 10) || 0);
      return Math.round(f * 30.48 + i * 2.54);
    };
    const toKg = (lb?: string) => {
      const n = parseFloat(lb || "0") || 0;
      return Math.round(n * 0.45359237 * 10) / 10;
    };

    // ---- find user by short id or mongo _id
    const byId =
      /^[a-f0-9]{24}$/.test(userId || "")
        ? { $or: [{ userId }, { _id: userId }] }
        : { userId };
    const user = await User.findOne(byId);
    if (!user) return res.status(400).json({ error: "user not found" });

    /* ---------- build $set for User ---------- */
    const setUser: any = {};
    const normalizeList = (input?: unknown): string[] => {
      const list = Array.isArray(input) ? input : [];
      const seen = new Set<string>();
      const out: string[] = [];
      for (const raw of list) {
        const str = typeof raw === "string" ? raw.trim() : String(raw ?? "").trim();
        if (!str) continue;
        const key = str.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        out.push(str);
      }
      return out;
    };

    const dietList = normalizeList(form.dietStyles);
    if (form.dietOther?.trim()) {
      dietList.push(form.dietOther.trim());
    }
    const dietUnique = normalizeList(dietList);
    setUser.dietStyles = dietUnique;
    setUser.diet = dietUnique.length ? dietUnique.join(", ") : null;
    setUser.dietOther = form.dietOther?.trim() ? form.dietOther.trim() : null;

    const allergyList = normalizeList([
      ...(Array.isArray(form.allergies) ? form.allergies : []),
      ...toList(form.allergyOther),
    ]);
    setUser.allergies = allergyList;

    if (form.activity && ACTIVITY_TO_LEVEL[form.activity]) {
      setUser.physicalActivity = ACTIVITY_TO_LEVEL[form.activity];
    } else {
      setUser.physicalActivity = null;
    }

    const goal = form.goal?.trim() ?? "";
    setUser.healthGoal = goal ? goal : null;

    if (form.age && /^\d+$/.test(form.age)) {
      setUser.age = parseInt(form.age, 10);
    } else {
      setUser.age = null;
    }

    // Height/Weight normalize to metric for storage
    setUser.measurementPreference = form.measurement === "Metric" ? "Metric" : "US";

    if (form.measurement === "Metric") {
      if (form.heightCm && /^\d+$/.test(form.heightCm)) {
        setUser.height = parseInt(form.heightCm, 10);
      } else {
        setUser.height = null;
      }
      if (form.weightKg && /^\d+$/.test(form.weightKg)) {
        setUser.weight = parseInt(form.weightKg, 10);
      } else {
        setUser.weight = null;
      }
    } else {
      const cm = toCm(form.heightFt, form.heightIn);
      setUser.height = cm > 0 ? cm : null;
      const kg = toKg(form.weightLb);
      setUser.weight = kg > 0 ? kg : null;
    }

    const skill = form.skill?.trim() ?? "";
    setUser.cookingSkill = skill || null;

    const avoid = form.avoidIngredients?.trim() ?? "";
    setUser.avoidIngredients = avoid ? avoid.slice(0, 105) : null;

    setUser.dateOfBirth = form.dob && /^\d{4}-\d{2}-\d{2}$/.test(form.dob.trim()) ? form.dob.trim() : null;

    setUser.nutritionConsent =
      form.consent === "Yes" || form.consent === "No" ? form.consent : null;

    await User.updateOne({ _id: user._id }, { $set: setUser });

    /* ---------- update HouseholdSettings ---------- */
    const setHs: any = {};
    const applianceList = normalizeList([
      ...(Array.isArray(form.appliances) ? form.appliances : []),
      ...toList(form.applianceOther),
    ]);
    setHs.appliances = applianceList;

    if (typeof form.nudgesOn === "boolean") {
      setHs["reminderDefaults.leadDays"] = form.nudgesOn
        ? NUDGE_LEAD_TO_DAYS[form.nudgeLead || "1 week"]
        : null; // OFF if false
    }

    await HouseholdSettings.updateOne(
      { householdId },
      { $set: { ...setHs }, $setOnInsert: { householdId } },
      { upsert: true }
    );

    return res.json({ ok: true });
  } catch (err: any) {
    console.error("onboarding/save error:", err?.message);
    return res.status(500).json({ error: "internal error" });
  }
});

/* ===================== Household settings ===================== */
// GET /household/settings?householdId=hh_xxx
app.get("/household/settings", async (req, res) => {
  try {
    const householdId = String(req.query.householdId || "").trim();
    if (!householdId) return res.status(400).json({ error: "householdId required" });

    const hs = await HouseholdSettings.findOne({ householdId }).lean();
    if (!hs) {
      return res.json({
        ok: true,
        settings: {
          categories: DEFAULT_CATEGORIES,
          timezone: "UTC",
          appliances: [],
        },
      });
    }
    return res.json({
      ok: true,
      settings: {
        categories: hs.categories || DEFAULT_CATEGORIES,
        timezone: hs.timezone,
        appliances: hs.appliances || [],
      },
    });
  } catch (e) {
    console.error("settings GET error", e);
    res.status(500).json({ error: "internal error" });
  }
});

// POST /household/settings/categories
app.post("/household/settings/categories", async (req, res) => {
  try {
    const { householdId, categories } = (req.body ?? {}) as {
      householdId?: string;
      categories?: unknown;
    };

    const id = String(householdId || "").trim();
    if (!id || !Array.isArray(categories)) {
      return res.status(400).json({ error: "householdId and categories array required" });
    }

    const cleaned = dedupeCats(categories as string[], 50);
    await HouseholdSettings.updateOne(
      { householdId: id },
      { $set: { categories: cleaned }, $setOnInsert: { householdId: id } },
      { upsert: true }
    );

    return res.json({ ok: true, categories: cleaned });
  } catch (e) {
    console.error("settings categories update error", e);
    return res.status(500).json({ error: "internal error" });
  }
});

/* ===================== Inventory helpers ===================== */
const normalizeBarcode = (s?: string) => String(s || "").trim().toLowerCase();

async function getProductIdByBarcode(barcodeRaw: string) {
  const barcode = normalizeBarcode(barcodeRaw);
  if (!barcode) return null;
  const prod = await Product.findOne({ barcodes: barcode }).select("_id").lean();
  return prod?._id ?? null;
}

/* ===================== Inventory misc endpoints ===================== */
// GET /inventory/category-suggest?householdId=...&barcode=...
app.get("/inventory/category-suggest", async (req, res) => {
  try {
    const householdId = String(req.query.householdId || "").trim();
    const barcodeRaw = String(req.query.barcode || "").trim();
    if (!householdId || !barcodeRaw) {
      return res.status(400).json({ error: "householdId and barcode required" });
    }
    const barcode = barcodeRaw.toLowerCase();

    const map = await BarcodeCategoryMap.findOne({ householdId, barcode }).lean();
    return res.json({
      ok: true,
      category: map?.category ?? null,
      source: map ? "map" : null,
    });
  } catch (e) {
    console.error("category-suggest error", e);
    res.status(500).json({ error: "internal error" });
  }
});

// GET /inventory/count-by-barcode?householdId=...&barcode=...
app.get("/inventory/count-by-barcode", async (req, res) => {
  try {
    const householdId = String(req.query.householdId || "").trim();
    const barcodeRaw = String(req.query.barcode || "").trim();
    if (!householdId || !barcodeRaw) {
      return res.status(400).json({ error: "householdId and barcode required" });
    }

    const productId = await getProductIdByBarcode(barcodeRaw);
    if (!productId) return res.json({ ok: true, quantity: 0 });

    const inv = await InventoryItem.findOne({ householdId, productId })
      .select("quantity")
      .lean();

    return res.json({ ok: true, quantity: inv?.quantity ?? 0 });
  } catch (e) {
    console.error("count-by-barcode error", e);
    res.status(500).json({ error: "internal error" });
  }
});

// GET /inventory/list?householdId=...
app.get("/inventory/list", async (req, res) => {
  try {
    const householdId = String(req.query.householdId || "").trim();
    if (!householdId) {
      return res.status(400).json({ error: "householdId required" });
    }

    const items = await InventoryItem.find({ householdId })
      .populate({ path: "productId", select: INVENTORY_PRODUCT_FIELDS })
      .lean();

    res.json({ ok: true, items });
  } catch (e) {
    console.error("inventory list error", e);
    res.status(500).json({ error: "internal error" });
  }
});

// POST /inventory/bulk-delete
app.post("/inventory/bulk-delete", async (req, res) => {
  try {
    const { householdId, itemIds } = (req.body ?? {}) as {
      householdId?: string;
      itemIds?: unknown;
    };

    const id = String(householdId || "").trim();
    if (!id || !Array.isArray(itemIds) || itemIds.length === 0) {
      return res.status(400).json({ error: "householdId and itemIds required" });
    }

    const permCheck = await ensureHouseholdPermission(req, id, "canEdit");
    if (!permCheck.ok) {
      return res.status(permCheck.status).json({ error: permCheck.error });
    }

    const validIds = (itemIds as any[])
      .map((value) => String(value || "").trim())
      .filter((value) => mongoose.Types.ObjectId.isValid(value));

    if (validIds.length === 0) {
      return res.status(400).json({ error: "no valid itemIds" });
    }

    const result = await InventoryItem.deleteMany({ householdId: id, _id: { $in: validIds } });
    return res.json({ ok: true, deleted: result.deletedCount ?? 0 });
  } catch (e) {
    console.error("inventory bulk-delete error", e);
    return res.status(500).json({ error: "internal error" });
  }
});

// POST /inventory/bulk-move-category
app.post("/inventory/bulk-move-category", async (req, res) => {
  try {
    const { householdId, itemIds, category } = (req.body ?? {}) as {
      householdId?: string;
      itemIds?: unknown;
      category?: unknown;
    };

    const id = String(householdId || "").trim();
    if (!id || !Array.isArray(itemIds) || itemIds.length === 0) {
      return res.status(400).json({ error: "householdId and itemIds required" });
    }

    const permCheck = await ensureHouseholdPermission(req, id, "canEdit");
    if (!permCheck.ok) {
      return res.status(permCheck.status).json({ error: permCheck.error });
    }

    const validIds = (itemIds as any[])
      .map((value) => String(value || "").trim())
      .filter((value) => mongoose.Types.ObjectId.isValid(value));

    if (validIds.length === 0) {
      return res.status(400).json({ error: "no valid itemIds" });
    }

    let nextCategory: string | null = null;
    if (typeof category === "string") {
      const trimmed = category.trim().slice(0, 50);
      nextCategory = trimmed ? trimmed : null;
    } else if (category === null) {
      nextCategory = null;
    }

    const updateResult = await InventoryItem.updateMany(
      { householdId: id, _id: { $in: validIds } },
      { $set: { category: nextCategory } }
    );

    const matched = (updateResult as any).matchedCount ?? (updateResult as any).n ?? 0;
    const modified = (updateResult as any).modifiedCount ?? (updateResult as any).nModified ?? 0;

    return res.json({ ok: true, matched, modified, category: nextCategory });
  } catch (e) {
    console.error("inventory bulk-move-category error", e);
    return res.status(500).json({ error: "internal error" });
  }
});

/* ===================== Uploads ===================== */
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOAD_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || "").toLowerCase() || ".jpg";
    const name = `${Date.now()}-${Math.random().toString(36).slice(2)}${ext}`;
    cb(null, name);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (_req, file, cb: FileFilterCallback) => {
    if (/^image\/(jpe?g|png|webp|gif)$/i.test(file.mimetype)) return cb(null, true);
    cb(new Error("Only image files are allowed"));
  },
});

// POST /upload/image -> { ok:true, url:"/uploads/xxxx.jpg" }
app.post("/upload/image", upload.single("file"), (req: Request, res: Response) => {
  if (!req.file) return res.status(400).json({ error: "file required" });
  return res.json({ ok: true, url: `/uploads/${req.file.filename}` });
});

/* ===================== Manual Add ===================== */
type ManualAddBody = {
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
};

app.post("/inventory/manual-add", async (req: Request, res: Response) => {
  try {
    const b = (req.body ?? {}) as ManualAddBody;

    // ---- required fields
    const name = String(b?.product?.name || "").trim();
    const householdId = String(b?.householdId || "").trim();
    if (!householdId || !name) {
      return res.status(400).json({ error: "householdId and product.name are required" });
    }

    const permCheck = await ensureHouseholdPermission(req, householdId, "canAddManual");
    if (!permCheck.ok) {
      return res.status(permCheck.status).json({ error: permCheck.error });
    }

    // ---- (A) Clean perServing: only finite numbers
    const rawServ = (b?.product?.perServing ?? {}) as Record<string, unknown>;
    const perServing: Record<string, number> = {};
    for (const [k, v] of Object.entries(rawServ)) {
      const n = typeof v === "number" ? v : Number(v);
      if (Number.isFinite(n)) perServing[k] = n;
    }
    const hasServingData = Object.keys(perServing).length > 0;

    // ---- (B) Generate a unique placeholder barcode to satisfy unique index
    const manualCode =
      `manual:${Date.now().toString(36)}-${(crypto as any).randomUUID?.() || Math.random().toString(36).slice(2,10)}`;

    // ---- (C) Create Product (manual flow uses a synthetic barcode)
    const prod = await Product.create({
      barcodes: [manualCode],                 // <<ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â important line
      name,
      brand: b.product.brand?.trim() || undefined,
      image: b.product.image ?? null,
      servingSizeText: b.product.servingSizeText,
      hasServingData,
      perServing,
      per100g: {}, // optional for manual flow
      source: "manual",
      lastVerifiedAt: new Date(),
    });

    // ---- (D) Clean dates: valid Date objects only; never nulls
   const rawDates: ExpiryInput[] = Array.isArray(b?.item?.expiryDates)
  ? (b.item!.expiryDates as ExpiryInput[])
  : [];

const dates: Date[] = rawDates
  .map((v: ExpiryInput) => {
    if (!v) return null;
    const d = v instanceof Date ? v : new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  })
  .filter((d): d is Date => !!d);


    // enforce length guard (no more dates than quantity)
    const quantity = Math.max(1, Number(b?.item?.quantity ?? 1));
    if (dates.length > quantity) dates.length = quantity;

    // ---- (E) Category: normalize to null if empty
    const category =
      (b?.item?.category && String(b.item.category).trim()) || null;

    const reminderLeadDays = normalizeReminderLeadDays(b?.item?.reminderLeadDays);
    const reminderCadence = normalizeReminderCadence(b?.item?.reminderCadence);
    const nextReminderAt = computeNextReminderAtFromDates(dates, reminderLeadDays);

    // ---- (F) Create InventoryItem
    const inv = await InventoryItem.create({
      householdId,
      productId: (prod as any)._id,
      addedVia: "manual",
      quantity,
      expiryDates: dates,
      category,
      rememberCategory: false, // explicitly OFF for manual add
      reminderLeadDays,
      reminderCadence,
      nextReminderAt,
      lastReminderAt: null,
    });

    const item = await InventoryItem.findById(inv._id)
      .populate({ path: "productId", select: INVENTORY_PRODUCT_FIELDS })
      .lean();

    return res.json({ ok: true, item });
  } catch (err: any) {
    console.error("manual-add error:", err?.name, err?.message);
    if (err?.errors) {
      console.error(
        "manual-add validation:",
        Object.values(err.errors).map((e: any) => e?.message)
      );
    }
    const expose = req.headers["x-debug"] === "1";
    return res
      .status(500)
      .json({ error: expose && err?.message ? String(err.message) : "internal error" });
  }
});

/* ===================== Recipes (save/list/delete) ===================== */
type SaveRecipeBody = {
  householdId: string;
  title: string;
  content: string;
  userId?: string; // optional: usr_xxx or mongo _id
};

// POST /recipes/save -> { ok:true, recipe }
app.post("/recipes/save", async (req: Request, res: Response) => {
  try {
    const b = (req.body ?? {}) as SaveRecipeBody;
    const householdId = String(b?.householdId || "").trim();
    const title = String(b?.title || "").trim().slice(0, 200);
    const content = String(b?.content || "").trim();
    const userToken = String(b?.userId || "").trim();

    if (!householdId || !title || !content) {
      return res.status(400).json({ error: "householdId, title and content are required" });
    }

    let savedByUserId: any = null;
    if (userToken) {
      // accept either userId (usr_xxx) or ObjectId
      const q = userToken.startsWith("usr_") ? { userId: userToken } : { _id: userToken };
      const u = await User.findOne(q).select("_id");
      if (u) savedByUserId = (u as any)._id;
    }

    // If we couldn't resolve a user, fallback to first member of the household, if any
    if (!savedByUserId) {
      const hh = await Household.findOne({ householdId }).lean();
      const firstMemberId = hh?.members?.[0]?.userId;
      if (firstMemberId) savedByUserId = firstMemberId;
    }

    if (!savedByUserId) {
      return res.status(400).json({ error: "could not resolve user for recipe" });
    }

    const doc = await Recipe.create({
      title,
      content,
      savedByUserId,
      householdId,
    });

    return res.json({ ok: true, recipe: doc });
  } catch (err: any) {
    const expose = req.headers["x-debug"] === "1";
    return res.status(500).json({ error: expose && err?.message ? String(err.message) : "internal error" });
  }
});

// GET /recipes/list?householdId=... -> { ok:true, recipes: [...] }
app.get("/recipes/list", async (req: Request, res: Response) => {
  try {
    const householdId = String(req.query?.householdId || "").trim();
    if (!householdId) return res.status(400).json({ error: "householdId required" });
    const recipes = await Recipe.find({ householdId }).sort({ savedAt: -1, createdAt: -1 }).lean();
    return res.json({ ok: true, recipes });
  } catch (err: any) {
    const expose = req.headers["x-debug"] === "1";
    return res.status(500).json({ error: expose && err?.message ? String(err.message) : "internal error" });
  }
});

// DELETE /recipes/:id?householdId=...
app.delete("/recipes/:id", async (req: Request, res: Response) => {
  try {
    const id = String(req.params?.id || "").trim();
    const householdId = String(req.query?.householdId || "").trim();
    if (!id || !householdId) return res.status(400).json({ error: "id and householdId required" });

    const found = await Recipe.findOne({ _id: id, householdId });
    if (!found) return res.status(404).json({ error: "recipe not found" });

    await Recipe.deleteOne({ _id: id });
    return res.json({ ok: true });
  } catch (err: any) {
    const expose = req.headers["x-debug"] === "1";
    return res.status(500).json({ error: expose && err?.message ? String(err.message) : "internal error" });
  }
});

// PATCH /recipes/:id (update title/content) body: { householdId, title?, content? }
app.patch("/recipes/:id", async (req: Request, res: Response) => {
  try {
    const id = String(req.params?.id || "").trim();
    const b = (req.body ?? {}) as { householdId?: string; title?: string; content?: string };
    const householdId = String(b?.householdId || "").trim();
    const title = typeof b?.title === "string" ? b.title.trim() : undefined;
    const content = typeof b?.content === "string" ? b.content.trim() : undefined;
    if (!id || !householdId) return res.status(400).json({ error: "id and householdId required" });
    if (title === undefined && content === undefined) {
      return res.status(400).json({ error: "nothing to update" });
    }
    const update: Record<string, unknown> = {};
    if (title !== undefined) update.title = title.slice(0, 200);
    if (content !== undefined) update.content = content;

    const doc = await Recipe.findOneAndUpdate({ _id: id, householdId }, { $set: update }, { new: true });
    if (!doc) return res.status(404).json({ error: "recipe not found" });
    return res.json({ ok: true, recipe: doc });
  } catch (err: any) {
    const expose = req.headers["x-debug"] === "1";
    return res.status(500).json({ error: expose && err?.message ? String(err.message) : "internal error" });
  }
});


app.patch("/inventory/item/:itemId", async (req: Request, res: Response) => {
  try {
    const itemId = String(req.params.itemId || "").trim();
    const householdId = String(req.body?.householdId || "").trim();
    if (!mongoose.Types.ObjectId.isValid(itemId)) {
      return res.status(400).json({ error: "invalid itemId" });
    }
    if (!householdId) {
      return res.status(400).json({ error: "householdId required" });
    }

    const permCheck = await ensureHouseholdPermission(req, householdId, "canEdit");
    if (!permCheck.ok) {
      return res.status(permCheck.status).json({ error: permCheck.error });
    }

    const itemDoc = await InventoryItem.findOne({ _id: itemId, householdId })
      .populate({ path: "productId", select: INVENTORY_PRODUCT_FIELDS })
      .exec();
    if (!itemDoc) {
      return res.status(404).json({ error: "Item not found" });
    }

    const itemInput = (req.body?.item ?? {}) as Record<string, unknown>;
    const productInput = req.body?.product as Record<string, unknown> | undefined;

    let itemTouched = false;
    let productTouched = false;

    let nextQuantity = itemDoc.quantity ?? 1;

    if (Object.prototype.hasOwnProperty.call(itemInput, "quantity")) {
      const qtyRaw = Number((itemInput as any).quantity);
      if (!Number.isFinite(qtyRaw) || qtyRaw < 1) {
        return res.status(400).json({ error: "quantity must be >= 1" });
      }
      const qty = Math.round(qtyRaw);
      if (qty !== itemDoc.quantity) {
        itemDoc.quantity = qty;
        nextQuantity = qty;
        itemTouched = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(itemInput, "category")) {
      const raw = (itemInput as any).category;
      let nextCategory: string | null;
      if (raw === null || raw === undefined) {
        nextCategory = null;
      } else if (typeof raw === "string") {
        const trimmed = raw.trim().slice(0, 50);
        nextCategory = trimmed ? trimmed : null;
      } else {
        return res.status(400).json({ error: "category must be string or null" });
      }
      if (itemDoc.category !== nextCategory) {
        itemDoc.category = nextCategory;
        itemTouched = true; 
      }
    }

    let updatedExpiryDates: (Date | null)[] | null = null;
    if (Object.prototype.hasOwnProperty.call(itemInput, "expiryDates")) {
  const rawDates: ExpiryInput[] = Array.isArray((itemInput as any).expiryDates)
    ? ((itemInput as any).expiryDates as ExpiryInput[])
    : [];

  const cleaned: (Date | null)[] = rawDates.map((value: ExpiryInput) => {
    if (!value) return null;
    const d = value instanceof Date ? value : new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
  });

  const targetQty = nextQuantity;
  while (cleaned.length < targetQty) cleaned.push(null);
  if (cleaned.length > targetQty) cleaned.length = targetQty;

  updatedExpiryDates = cleaned;
  itemDoc.set("expiryDates", cleaned);
  itemTouched = true;
}



    if (Object.prototype.hasOwnProperty.call(itemInput, "reminderLeadDays")) {
      const lead = normalizeReminderLeadDays((itemInput as any).reminderLeadDays);
      if (itemDoc.reminderLeadDays !== lead) {
        itemDoc.reminderLeadDays = lead;
        itemTouched = true;
      }
    }

    if (Object.prototype.hasOwnProperty.call(itemInput, "reminderCadence")) {
      const cadence = normalizeReminderCadence((itemInput as any).reminderCadence);
      if (itemDoc.reminderCadence !== cadence) {
        itemDoc.reminderCadence = cadence;
        itemTouched = true;
      }
    }

    if (itemTouched) {
  const expiryInputs: ExpiryInput[] =
    updatedExpiryDates ?? ((itemDoc.expiryDates as unknown) as ExpiryInput[]) ?? [];
  itemDoc.nextReminderAt = computeNextReminderAtFromDates(
    expiryInputs,
    itemDoc.reminderLeadDays ?? null
  );
}


    const productDoc = itemDoc.productId as any;
    const isManualProduct = productDoc?.source === "manual";
    const isManualItem = itemDoc.addedVia === "manual" || isManualProduct;

    if (isManualProduct && itemDoc.addedVia !== "manual") {
      itemDoc.addedVia = "manual";
      itemTouched = true;
    }

    if (productInput && Object.keys(productInput).length > 0) {
      if (!isManualItem) {
        return res.status(400).json({ error: "Product details are read-only for scanned items" });
      }
      if (Object.prototype.hasOwnProperty.call(productInput, "name")) {
        const name = String(productInput.name || "").trim();
        if (!name) return res.status(400).json({ error: "name is required" });
        if (productDoc.name !== name) {
          productDoc.name = name;
          productTouched = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(productInput, "brand")) {
        const brandRaw = productInput.brand;
        const brand = typeof brandRaw === "string" && brandRaw.trim() ? brandRaw.trim() : null;
        if ((productDoc.brand ?? null) !== brand) {
          productDoc.brand = brand;
          productTouched = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(productInput, "image")) {
        const imageRaw = productInput.image;
        const image = imageRaw === null ? null : String(imageRaw || "").trim() || null;
        if ((productDoc.image ?? null) !== image) {
          productDoc.image = image;
          productTouched = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(productInput, "servingSizeText")) {
        const servingRaw = productInput.servingSizeText;
        const serving = typeof servingRaw === "string" && servingRaw.trim() ? servingRaw.trim() : null;
        if ((productDoc.servingSizeText ?? null) !== serving) {
          productDoc.servingSizeText = serving;
          productTouched = true;
        }
      }
      if (Object.prototype.hasOwnProperty.call(productInput, "perServing")) {
        const normalized: Record<string, number> = {};
        const source = (productInput.perServing ?? {}) as Record<string, unknown>;
        for (const [key, value] of Object.entries(source)) {
          const n = typeof value === "number" ? value : Number(value);
          if (Number.isFinite(n)) normalized[key] = n;
        }
        productDoc.perServing = normalized;
        productDoc.hasServingData = Object.keys(normalized).length > 0;
        productTouched = true;
      }
    }

    if (productTouched && typeof productDoc?.save === "function") {
      await productDoc.save();
    }
    if (itemTouched) {
      await itemDoc.save();
    }

    const updated = await InventoryItem.findById(itemDoc._id)
      .populate({ path: "productId", select: INVENTORY_PRODUCT_FIELDS })
      .lean();

    return res.json({ ok: true, item: updated });
  } catch (err) {
    console.error("inventory item update error", err);
    return res.status(500).json({ error: "internal error" });
  }
});


/* ===================== Error middleware ===================== */
app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
  if (err && err.message?.includes("Only image files are allowed")) {
    return res.status(400).json({ error: err.message });
  }
  console.error(err);
  res.status(500).json({ error: "internal error" });
});

/* ===================== Start ===================== */
async function start() {
  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) throw new Error("MONGO_URI is not set");
  await mongoose.connect(mongoUri);
  console.log("\u2705 MongoDB connected");

  // Helpful in dev to catch bad indexes early
  if (process.env.NODE_ENV !== "production") {
    await Promise.allSettled([
      User.syncIndexes(),
      AuthToken.syncIndexes(),
      Product.syncIndexes(),
      InventoryItem.syncIndexes(),
      BarcodeCategoryMap.syncIndexes(),
      Household.syncIndexes(),
      HouseholdSettings.syncIndexes(),
      Recipe.syncIndexes(),
    ]);
  }

  const port = Number(process.env.PORT) || 4000;
  app.listen(port, "0.0.0.0", () => console.log(`\uD83D\uDE80 API listening on :${port}`));
}

start().catch((err) => {
  console.error("\u274C Failed to start server:", err);
  process.exit(1);
});

/* ===================== Notes =====================
- Ensure your Product schema includes:
  - barcodes: { type: [String], index: true }
  - servingsCount: { type: Number, default: null }
- Ensure your User schema exposes: comparePassword(), emailVerified, householdId, timezone? (optional)
*/






