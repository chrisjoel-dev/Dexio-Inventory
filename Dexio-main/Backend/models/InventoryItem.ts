//backend/models/inventoryitem.ts
import mongoose, { Document, model, Model, Schema, Types } from "mongoose";

export type ReminderCadence = "once" | "daily" | "every2" | "every3";

export interface IInventoryItem extends Document {
  householdId: string;
  productId: Types.ObjectId;             // ref -> Product
  addedByUserId?: Types.ObjectId | null; // optional in your schema
  addedVia?: "scanner" | "manual";
  quantity: number;
  expiryDates: (Date | null)[];
  category?: string | null;

  rememberCategory: boolean;
  reminderLeadDays: number | null;
  reminderCadence: ReminderCadence;

  nextReminderAt?: Date | null;
  lastReminderAt?: Date | null;
}

const MAX_CATEGORY_LEN = 50;

const isDateOrNull = (d: any) => d === null || d instanceof Date || d === undefined;

const InventoryItemSchema = new Schema<IInventoryItem>(
  {
    householdId: { type: String, required: true, index: true, trim: true },
    productId: { type: Schema.Types.ObjectId, ref: "Product", required: true, index: true },
    addedByUserId: { type: Schema.Types.ObjectId, ref: "User", required: false, index: true, default: null },
    addedVia: { type: String, enum: ["scanner", "manual"], default: "scanner", index: true },

    quantity: { type: Number, required: true, min: 1, default: 1 },

    expiryDates: {
      type: [Schema.Types.Mixed], // allow Date|null
      default: [],
      validate: [
        {
          validator(this: IInventoryItem, arr: any[]) {
            // Every element must be Date or null/undefined
            return Array.isArray(arr) && arr.every(isDateOrNull);
          },
          message: "expiryDates must contain only Date or null values",
        },
        {
          // length must be ≤ quantity
          validator(this: IInventoryItem, arr: any[]) {
            return (arr?.length ?? 0) <= (this.quantity ?? 0);
          },
          message: "expiryDates length cannot exceed quantity",
        },
      ],
      // normalize undefined -> null for consistency
      set: (arr: any[]) => (Array.isArray(arr) ? arr.map((x) => (x === undefined ? null : x)) : []),
    },

    category: { type: String, default: null, trim: true, maxlength: MAX_CATEGORY_LEN },
    rememberCategory: { type: Boolean, default: true },

    // Reminders
    reminderLeadDays: { type: Number, default: null, min: 0 },
    reminderCadence: {
      type: String,
      enum: ["once", "daily", "every2", "every3"],
      default: "once",
    },
    nextReminderAt: { type: Date, default: null, index: true },
    lastReminderAt: { type: Date, default: null },
  },
  { timestamps: true }
);

// One row per product per household (toggle to false if you want multiples)
InventoryItemSchema.index({ householdId: 1, productId: 1 }, { unique: true });

// Common filters
InventoryItemSchema.index({ householdId: 1, category: 1 });

export const InventoryItem: Model<IInventoryItem> =
  mongoose.models.InventoryItem || model<IInventoryItem>("InventoryItem", InventoryItemSchema);

export default InventoryItem;
