import mongoose, { Document, model, Model, Schema } from "mongoose";

export interface IHouseholdSettings extends Document {
  householdId: string;

  // Categories (MRU); case-insensitive unique
  categories: string[];

  // Household-level appliances available (optional)
  appliances: string[];

  // Defaults / preferences
  timezone: string; // IANA, e.g. "America/Puerto_Rico"
  /** @deprecated Use per-user defaults stored on User.reminderDefaults. */
  reminderDefaults: {
    leadDays: number | null; // e.g., 7 or null = off
    cadence: "once" | "daily" | "every2" | "every3";
  };
  notify: {
    email: boolean;
    push: boolean;
  };
}

const MAX_CATEGORY_LEN = 50; // ⬅ matches the scanner UI limit

function normalize(s: string) {
  return String(s || "").trim();
}
function dedupeCaseInsensitive(list: string[], maxLen = 50) {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of (list || []).map(normalize).filter(Boolean)) {
    const key = raw.toLowerCase();
    if (!seen.has(key)) {
      out.push(raw.slice(0, maxLen));
      seen.add(key);
    }
  }
  return out;
}

const HouseholdSettingsSchema = new Schema<IHouseholdSettings>(
  {
    householdId: { type: String, required: true, unique: true, index: true },

    categories: {
      type: [String],
      default: [],
      set(arr: string[]) {
        return dedupeCaseInsensitive(arr, MAX_CATEGORY_LEN);
      },
      validate: [
        {
          validator(arr: string[]) {
            return (arr || []).every((c) => typeof c === "string" && c.length <= MAX_CATEGORY_LEN);
          },
          message: `each category must be ≤ ${MAX_CATEGORY_LEN} characters`,
        },
        {
          validator(arr: string[]) {
            const lower = (arr || []).map((c) => c.toLowerCase());
            return lower.length === new Set(lower).size;
          },
          message: "categories must be unique case-insensitively",
        },
      ],
    },

    // NEW: household appliances (same trimming/dedupe rules)
    appliances: {
      type: [String],
      default: [],
      set(arr: string[]) {
        return dedupeCaseInsensitive(arr, 50);
      },
    },

    timezone: { type: String, default: "UTC", trim: true },

    // Deprecated: reminder defaults now live on the User document
    reminderDefaults: {
      leadDays: { type: Number, default: 7, min: 0 }, // null => off (client can set)
      cadence: {
        type: String,
        enum: ["once", "daily", "every2", "every3"],
        default: "once",
      },
    },

    notify: {
      email: { type: Boolean, default: true },
      push: { type: Boolean, default: true },
    },
  },
  { timestamps: true }
);

export const HouseholdSettings: Model<IHouseholdSettings> =
  mongoose.models.HouseholdSettings ||
  model<IHouseholdSettings>("HouseholdSettings", HouseholdSettingsSchema);

export default HouseholdSettings;
