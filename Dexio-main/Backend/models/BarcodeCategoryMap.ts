import mongoose, { Document, model, Model, Schema } from "mongoose";

export interface IBarcodeCategoryMap extends Document {
  householdId: string;
  barcode: string;   // stored lowercase
  category: string;  // as chosen by the user at that time
  updatedAt: Date;
  createdAt: Date;
}

const BarcodeCategoryMapSchema = new Schema<IBarcodeCategoryMap>(
  {
    householdId: { type: String, required: true }, // removed standalone index
    barcode: {
      type: String,
      required: true,
      trim: true,
      set: (v: string) => String(v || "").trim().toLowerCase(),
    },
    // match the client/server max (50)
    category: { type: String, required: true, trim: true, maxlength: 50 },
  },
  { timestamps: true }
);

// one mapping per (household, barcode)
BarcodeCategoryMapSchema.index({ householdId: 1, barcode: 1 }, { unique: true });

export const BarcodeCategoryMap: Model<IBarcodeCategoryMap> =
  mongoose.models.BarcodeCategoryMap ||
  model<IBarcodeCategoryMap>("BarcodeCategoryMap", BarcodeCategoryMapSchema);

export default BarcodeCategoryMap;
