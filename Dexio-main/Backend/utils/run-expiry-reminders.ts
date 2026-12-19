import "dotenv/config";

import mongoose from "mongoose";

import Household from "../models/Household";
import HouseholdSettings from "../models/HouseholdSettings";
import InventoryItem, {
  type ReminderCadence,
} from "../models/InventoryItem";
import "../models/Product";
import User from "../models/User";
import {
  sendExpiryReminderEmail,
  type ExpiryReminderEmailItem,
} from "./mailer";

const DAY_MS = 24 * 60 * 60 * 1000;
const DEFAULT_NOTIFICATIONS_ENABLED = true;

interface InventoryReminderCandidate {
  _id: mongoose.Types.ObjectId;
  householdId: string;
  productId: {
    _id: mongoose.Types.ObjectId;
    name: string;
    brand?: string | null;
  };
  quantity: number;
  expiryDates: Array<Date | string | null | undefined>;
  reminderLeadDays: number | null;
  reminderCadence: ReminderCadence;
  nextReminderAt?: Date | string | null;
  lastReminderAt?: Date | string | null;
}

interface LeanHouseholdMember {
  userId: mongoose.Types.ObjectId;
}

interface LeanHousehold {
  householdId: string;
  name?: string | null;
  members?: LeanHouseholdMember[];
}

interface LeanHouseholdSettings {
  householdId: string;
  reminderDefaults: {
    leadDays: number | null;
    cadence: ReminderCadence;
  };
  notify: {
    email: boolean;
    push: boolean;
  };
}

interface LeanUser {
  _id: mongoose.Types.ObjectId;
  name: string;
  email: string;
  emailVerified: boolean;
  notificationsEnabled?: boolean;
}

interface ReminderUpdate {
  itemId: mongoose.Types.ObjectId;
  cadence: ReminderCadence;
}

interface HouseholdReminderPayload {
  items: ExpiryReminderEmailItem[];
  updates: ReminderUpdate[];
}

type ExpiryInput = Date | string | null | undefined;

function getUserNotificationsEnabled(userLike: LeanUser | null | undefined): boolean {
  const value = userLike?.notificationsEnabled;
  return typeof value === "boolean" ? value : DEFAULT_NOTIFICATIONS_ENABLED;
}

function formatReminderError(err: unknown) {
  return err instanceof Error ? err.message : String(err);
}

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

function computeNextReminderAt(base: Date, cadence: ReminderCadence): Date | null {
  switch (cadence) {
    case "daily":
      return new Date(base.getTime() + DAY_MS);
    case "every2":
      return new Date(base.getTime() + 2 * DAY_MS);
    case "every3":
      return new Date(base.getTime() + 3 * DAY_MS);
    default:
      return null;
  }
}

function startOfDayMs(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

function computeDayDifference(expiry: Date, reference: Date): number {
  const delta = startOfDayMs(expiry) - startOfDayMs(reference);
  return Math.round(delta / DAY_MS);
}

export interface ReminderJobResult {
  householdsNotified: number;
  recipientsNotified: number;
  updatesPrepared: number;
  itemsUpdated: number;
  dryRun: boolean;
  emailsSuppressed: number;
}

interface RunReminderOptions {
  applyUpdates?: boolean;
  sendEmails?: boolean;
}

export async function runExpiryReminderJob(
  options: RunReminderOptions = {}
): Promise<ReminderJobResult> {
  const applyUpdates = options.applyUpdates !== false;
  const sendEmails = options.sendEmails !== false;
  const isDryRun = !applyUpdates;
  const now = new Date();

  const candidates = (await InventoryItem.find({
    quantity: { $gt: 0 },
    expiryDates: { $exists: true, $ne: [] },
  })
    .populate<{ productId: InventoryReminderCandidate["productId"] }>({
      path: "productId",
      select: "name brand",
    })
    .lean()) as unknown as InventoryReminderCandidate[];

  if (!candidates.length) {
    return {
      householdsNotified: 0,
      recipientsNotified: 0,
      updatesPrepared: 0,
      itemsUpdated: 0,
      dryRun: !applyUpdates,
      emailsSuppressed: 0,
    };
  }

  const householdIds = Array.from(new Set(candidates.map((item) => item.householdId)));
  if (!householdIds.length) {
    return {
      householdsNotified: 0,
      recipientsNotified: 0,
      updatesPrepared: 0,
      itemsUpdated: 0,
      dryRun: !applyUpdates,
      emailsSuppressed: 0,
    };
  }

  const [rawSettings, rawHouseholds] = await Promise.all([
    HouseholdSettings.find({ householdId: { $in: householdIds } }).lean(),
    Household.find({ householdId: { $in: householdIds } }).lean(),
  ]);

  const settingsList = rawSettings as LeanHouseholdSettings[];
  const householdList = rawHouseholds as LeanHousehold[];

  const settingsMap = new Map(settingsList.map((s) => [s.householdId, s]));
  const householdMap = new Map(householdList.map((h) => [h.householdId, h]));

  const memberIds = new Set<string>();
  for (const household of householdList) {
    for (const member of household.members ?? []) {
      memberIds.add(String(member.userId));
    }
  }

  const users = memberIds.size
    ? ((await User.find({ _id: { $in: Array.from(memberIds) } }).lean()) as unknown as LeanUser[])
    : [];

  const userMap = new Map(users.map((u) => [String(u._id), u]));

  const remindersByHousehold = new Map<string, HouseholdReminderPayload>();

  for (const item of candidates) {
    if (!item.quantity || item.quantity <= 0) {
      continue;
    }

    const settings = settingsMap.get(item.householdId);
    const leadDays = item.reminderLeadDays ?? settings?.reminderDefaults?.leadDays ?? null;
    if (leadDays === null) {
      continue;
    }

    const normalizedDates = normalizeExpiryDateArray(item.expiryDates ?? []);
    if (!normalizedDates.length) {
      continue;
    }

    const earliestExpiry = normalizedDates[0];
    const reminderTime = earliestExpiry.getTime() - leadDays * DAY_MS;
    if (Number.isNaN(reminderTime) || reminderTime > now.getTime()) {
      continue;
    }

    const cadence = (item.reminderCadence ||
      settings?.reminderDefaults?.cadence ||
      "once") as ReminderCadence;

    if (item.nextReminderAt) {
      const nextReminderTime = new Date(item.nextReminderAt).getTime();
      if (!Number.isNaN(nextReminderTime) && nextReminderTime > now.getTime()) {
        continue;
      }
    }

    if (cadence === "once" && item.lastReminderAt) {
      const lastReminderTime = new Date(item.lastReminderAt).getTime();
      if (!Number.isNaN(lastReminderTime) && lastReminderTime >= reminderTime) {
        continue;
      }
    }

    const diffMs = earliestExpiry.getTime() - now.getTime();
    const daysUntil = computeDayDifference(earliestExpiry, now);

    const product = item.productId;
    if (!product || !product.name) {
      continue;
    }

    const payload =
      remindersByHousehold.get(item.householdId) ??
      { items: [], updates: [] };

    payload.items.push({
      name: product.name,
      brand: product.brand ?? null,
      quantity: item.quantity,
      expiryDate: earliestExpiry,
      daysUntil,
    });

    payload.updates.push({
      itemId: item._id,
      cadence,
    });

    remindersByHousehold.set(item.householdId, payload);
  }

  if (!remindersByHousehold.size) {
    return {
      householdsNotified: 0,
      recipientsNotified: 0,
      updatesPrepared: 0,
      itemsUpdated: 0,
      dryRun: !applyUpdates,
      emailsSuppressed: 0,
    };
  }

  const updatesToApply: Array<{
    updateOne: {
      filter: { _id: mongoose.Types.ObjectId };
      update: { $set: { lastReminderAt: Date; nextReminderAt: Date | null } };
    };
  }> = [];
  let totalRecipients = 0;
  let householdsNotified = 0;
  let emailsSuppressed = 0;

  for (const [householdId, payload] of remindersByHousehold.entries()) {
    const settings = settingsMap.get(householdId);
    if (settings?.notify?.email === false) {
      continue;
    }

    const household = householdMap.get(householdId);
    const memberIdsForHousehold = household?.members?.map((m) => String(m.userId)) ?? [];
    const recipients = memberIdsForHousehold
      .map((id) => userMap.get(id) ?? null)
      .filter((user): user is LeanUser => {
        if (!user) return false;
        if (!user.email || !user.emailVerified) return false;
        if (!getUserNotificationsEnabled(user)) return false;
        return true;
      });

    if (!recipients.length) {
      continue;
    }

    let sentAny = false;
    for (const recipient of recipients) {
      if (!sendEmails) {
        console.log(
          `[expiry-reminder] email suppressed -> ${recipient.email} (${recipient.name || "Dexio member"})`
        );
        emailsSuppressed += 1;
        sentAny = true;
        totalRecipients += 1;
        continue;
      }

      try {
        await sendExpiryReminderEmail(recipient.email, recipient.name, payload.items, {
          householdName: household?.name ?? undefined,
        });
        sentAny = true;
        totalRecipients += 1;
      } catch (err) {
        console.error("[expiry-reminder] email error:", formatReminderError(err));
      }
    }

    if (!sentAny) {
      continue;
    }

    householdsNotified += 1;
    const stamp = new Date();
    for (const update of payload.updates) {
      const nextReminderAt = computeNextReminderAt(stamp, update.cadence);
      updatesToApply.push({
        updateOne: {
          filter: { _id: update.itemId },
          update: { $set: { lastReminderAt: stamp, nextReminderAt } },
        },
      });
    }
  }

  let itemsUpdated = 0;
  if (applyUpdates && updatesToApply.length) {
    await InventoryItem.bulkWrite(updatesToApply);
    itemsUpdated = updatesToApply.length;
  }

  return {
    householdsNotified,
    recipientsNotified: totalRecipients,
    updatesPrepared: updatesToApply.length,
    itemsUpdated,
    dryRun: !applyUpdates,
    emailsSuppressed,
  };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const dryRun = args.has("--dry-run") || args.has("--no-write") || args.has("-d");
  const suppressEmails =
    args.has("--no-email") || args.has("--skip-email") || args.has("--dry-run-no-email");

  const mongoUri = process.env.MONGO_URI;
  if (!mongoUri) {
    throw new Error("MONGO_URI is not set");
  }

  await mongoose.connect(mongoUri);
  console.log("✅ MongoDB connected");

  try {
    const result = await runExpiryReminderJob({
      applyUpdates: !dryRun,
      sendEmails: !suppressEmails,
    });
    const summaryParts = [
      `households=${result.householdsNotified}`,
      `recipients=${result.recipientsNotified}`,
      `updatesPrepared=${result.updatesPrepared}`,
    ];
    if (result.dryRun) {
      summaryParts.push("updatesApplied=0 (dry-run)");
    } else {
      summaryParts.push(`updatesApplied=${result.itemsUpdated}`);
    }
    if (result.emailsSuppressed > 0) {
      summaryParts.push(`emailsSuppressed=${result.emailsSuppressed}`);
    }
    console.log(`[expiry-reminder] run complete | ${summaryParts.join(" ")}`);
  } catch (err) {
    console.error("[expiry-reminder] job failed:", formatReminderError(err));
    process.exitCode = 1;
  } finally {
    await mongoose.disconnect();
    console.log("🔌 MongoDB disconnected");
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error("[expiry-reminder] unexpected failure:", err);
    process.exitCode = 1;
  });
}
