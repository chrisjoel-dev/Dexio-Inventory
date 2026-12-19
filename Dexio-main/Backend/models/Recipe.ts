// Backend/models/Recipe.ts
import mongoose, { Document, Model, Schema, Types, model } from "mongoose";

export interface IRecipe extends Document {
  title: string;
  content: string;                  // the AI paragraph / markdown
  savedByUserId: Types.ObjectId;    // ref -> User
  householdId: string;
  savedAt: Date;

  // optional / future
  usedProducts?: Types.ObjectId[];  // ref -> Product
  nutritionSummary?: {
    calories_kcal?: number;
    protein_g?: number;
    carbs_g?: number;
    fat_g?: number;
  };
}

const RecipeSchema = new Schema<IRecipe>(
  {
    title: { type: String, required: true, trim: true },
    content: { type: String, required: true },

    savedByUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    householdId: { type: String, required: true, index: true, trim: true },
    savedAt: { type: Date, default: Date.now, immutable: true },

    usedProducts: [{ type: Schema.Types.ObjectId, ref: "Product" }],
    nutritionSummary: {
      calories_kcal: Number,
      protein_g: Number,
      carbs_g: Number,
      fat_g: Number,
    },
  },
  { timestamps: true }
);

export const Recipe: Model<IRecipe> =
  mongoose.models.Recipe || model<IRecipe>("Recipe", RecipeSchema);

export default Recipe;
