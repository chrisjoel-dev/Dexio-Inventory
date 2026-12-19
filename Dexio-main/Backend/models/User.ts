import bcrypt from "bcryptjs";
import crypto from "crypto";
import mongoose, { Document, Model, Schema } from "mongoose";
import { type ReminderCadence } from "./InventoryItem";

export type PhysicalActivityLevel = "light" | "moderate" | "intense";

export interface IUser extends Document {
  // APP
  name: string;
  email: string;
  password: string; // select:false

  // BACKEND
  userId: string;
  householdId?: string | null;
  createdAt: Date;

  // Email verification
  emailVerified: boolean;
  emailVerifiedAt?: Date | null;

  // Profile (optional, keep simple to avoid conflicts)
  diet?: string;
  age?: number;
  height?: number;             // store as centimeters
  weight?: number;             // store as kilograms
  physicalActivity?: PhysicalActivityLevel;
  allergies?: string[];
  healthGoal?: string;
  dietStyles?: string[];
  dietOther?: string | null;
  cookingSkill?: string | null;
  avoidIngredients?: string | null;
  measurementPreference?: "US" | "Metric" | null;
  dateOfBirth?: string | null; // YYYY-MM-DD
  nutritionConsent?: "Yes" | "No" | null;

  // Timezone (optional per-user override)
  timezone?: string;

  // Notifications
  notificationsEnabled: boolean;
  reminderDefaults?: ReminderDefaults;

  comparePassword(candidate: string): Promise<boolean>;
}

export type ReminderLeadDaysOption = 0 | 1 | 3 | 7 | 14 | 21 | 28;
export interface ReminderDefaults {
  leadDays: ReminderLeadDaysOption;
  cadence: ReminderCadence;
}

type IUserJSON = Omit<IUser, "password" | "comparePassword"> & { password?: string };

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/i;
export const PASSWORD_RE = /^(?=.*[A-Z])(?=.*(?:\d|[^A-Za-z0-9])).{8,}$/;

const slugify = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");

const shortId = () => crypto.randomUUID().replace(/-/g, "").slice(0, 10);

interface IUserModel extends Model<IUser> {
  findByEmailWithPassword(email: string): Promise<IUser | null>;
}

const REMINDER_CADENCE_VALUES: ReminderCadence[] = ["once", "daily", "every2", "every3"];
export const REMINDER_LEAD_DAY_OPTIONS: ReminderLeadDaysOption[] = [0, 1, 3, 7, 14, 21, 28];

const dedupeStrings = (list?: unknown[]): string[] => {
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

const UserSchema: Schema<IUser> = new Schema<IUser>(
  {
    name: { type: String, required: true, trim: true },
    email: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      validate: { validator: (v: string) => EMAIL_RE.test(v), message: "invalid email format" },
    },
    password: {
      type: String,
      required: true,
      select: false,
      validate: {
        validator: (v: string) => PASSWORD_RE.test(v),
        message: "password must be ≥8 chars, include ≥1 uppercase, and ≥1 number or symbol",
      },
    },

    userId: {
      type: String,
      unique: true,
      default: () => `usr_${shortId()}`,
      immutable: true,
    },
    householdId: {
      type: String,
      index: true,
      default: function (this: IUser) {
        const base =
          (this.name && slugify(this.name)) ||
          (this.email && slugify(this.email.split("@")[0])) ||
          "household";
        return `hh_${base}-${shortId().slice(0, 4)}`;
      },
    },
    createdAt: { type: Date, default: Date.now, immutable: true },

    emailVerified: { type: Boolean, default: false },
    emailVerifiedAt: { type: Date, default: null },

    // Simple, non-restrictive profile fields
    diet: { type: String, trim: true, default: null },
    age: { type: Number, min: 0, default: null },
    height: { type: Number, min: 0, default: null }, // cm
    weight: { type: Number, min: 0, default: null }, // kg
    physicalActivity: { type: String, enum: ["light", "moderate", "intense"], default: null },
    allergies: { type: [String], default: [] },
    healthGoal: { type: String, trim: true, default: null },
    dietStyles: {
      type: [String],
      default: [],
      set(arr: string[]) {
        return dedupeStrings(arr);
      },
    },
    dietOther: { type: String, trim: true, default: null },
    cookingSkill: { type: String, trim: true, default: null },
    avoidIngredients: { type: String, trim: true, default: null },
    measurementPreference: {
      type: String,
      enum: ["US", "Metric"],
      default: "US",
    },
    dateOfBirth: { type: String, trim: true, default: null },
    nutritionConsent: {
      type: String,
      enum: ["Yes", "No"],
      default: null,
    },

    timezone: { type: String, default: null },

    notificationsEnabled: { type: Boolean, default: true },

    reminderDefaults: {
      leadDays: {
        type: Number,
        enum: REMINDER_LEAD_DAY_OPTIONS,
        default: 3,
      },
      cadence: {
        type: String,
        enum: REMINDER_CADENCE_VALUES,
        default: "once",
      },
    },
  },
  {
    toJSON: {
      transform: (_doc, ret: IUserJSON) => {
        delete ret.password;
        return ret;
      },
    },
    timestamps: false,
  }
);

UserSchema.statics.findByEmailWithPassword = function (email: string) {
  return this.findOne({ email }).select("+password");
};

UserSchema.pre("save", async function (next) {
  const user = this as IUser;
  if (!user.isModified("password")) return next();
  const rounds = Number(process.env.BCRYPT_ROUNDS || 10);
  try {
    user.password = await bcrypt.hash(user.password, rounds);
    next();
  } catch (e) {
    next(e as any);
  }
});

UserSchema.methods.comparePassword = function (candidate: string) {
  return bcrypt.compare(candidate, this.password);
};

const User =
  (mongoose.models.User as IUserModel) ||
  mongoose.model<IUser, IUserModel>("User", UserSchema);

export default User;
