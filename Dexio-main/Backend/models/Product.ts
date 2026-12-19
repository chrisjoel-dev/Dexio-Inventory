//backend/models/product.ts
import mongoose, { Document, model, Model, Schema } from "mongoose";

export interface INutriValues {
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
}

export interface IProduct extends Document {
  barcodes: string[];              // normalized lowercased
  name: string;
  brand?: string;
  image?: string | null;
  servingSizeText?: string;

  // NEW: numeric serving metadata
  servingQuantity?: number | null; // e.g. 93
  servingUnit?: string | null;     // e.g. "g", "ml", "piece"
  servingsCount?: number | null;   // computed/explicit

  hasServingData: boolean;

  per100g: INutriValues;
  perServing: INutriValues;

  source: "OFF" | "USDA" | "manual";
  sourceId?: string | null;        // e.g., OFF code
  sourceUrl?: string | null;

  qualityScore?: number;
  lastVerifiedAt: Date;

  defaultCategory?: string | null;
}

const normalizeBarcodes = (arr?: string[]) =>
  Array.from(
    new Set(
      (arr || [])
        .map((s) => String(s || "").trim().toLowerCase())
        .filter((s) => !!s)
    )
  );

const NutriSchema = new Schema<INutriValues>(
  {
    calories_kcal: Number,
    fat_g: Number,
    satfat_g: Number,
    transfat_g: Number,
    cholesterol_mg: Number,
    sodium_mg: Number,
    carbs_g: Number,
    fiber_g: Number,
    sugars_g: Number,
    added_sugars_g: Number,
    protein_g: Number,
  },
  { _id: false }
);

const ProductSchema = new Schema<IProduct>(
  {
    barcodes: {
      type: [String],
      default: [],
     // index: true, // multi-key + unique index below
      set: normalizeBarcodes,
    },
    name: { type: String, required: true, trim: true, index: true },
    brand: { type: String, trim: true, index: true },
    image: { type: String, default: null },
    servingSizeText: String,

    // NEW serving numerics
    servingQuantity: { type: Number, default: null, min: 0 },
    servingUnit: { type: String, default: null, trim: true },
    servingsCount: { type: Number, default: null, min: 0 },

    hasServingData: { type: Boolean, default: false },

    per100g: { type: NutriSchema, default: {} },
    perServing: { type: NutriSchema, default: {} },

    source: { type: String, enum: ["OFF", "USDA", "manual"], default: "OFF" },
    sourceId: { type: String, default: null, trim: true },
    sourceUrl: { type: String, default: null, trim: true },

    qualityScore: Number,
    lastVerifiedAt: { type: Date, default: Date.now },

    defaultCategory: { type: String, default: null, trim: true, maxlength: 22 },
  },
  { timestamps: true }
);

// Enforce uniqueness of each barcode value across all products
ProductSchema.index({ barcodes: 1 }, { unique: true, sparse: true });

// Helpful combined index
ProductSchema.index({ brand: 1, name: 1 });

export const Product: Model<IProduct> =
  mongoose.models.Product || model<IProduct>("Product", ProductSchema);

export default Product;
