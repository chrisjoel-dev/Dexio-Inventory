import mongoose, { Document, Model, Schema, Types } from "mongoose";

export interface IHouseholdMemberPermissions {
  canScan: boolean;
  canEdit: boolean;
  canAddManual: boolean;
}

export interface IHouseholdMember {
  userId: Types.ObjectId; // ref -> User
  permissions: IHouseholdMemberPermissions;
  joinedAt: Date;
}

export interface IHousehold extends Document {
  householdId: string;
  name?: string | null;
  creatorUserId: Types.ObjectId; // ref -> User
  createdAt: Date;
  members: IHouseholdMember[];
}

const HouseholdMemberPermissionsSchema = new Schema<IHouseholdMemberPermissions>(
  {
    canScan: { type: Boolean, default: false },
    canEdit: { type: Boolean, default: false },
    canAddManual: { type: Boolean, default: false },
  },
  { _id: false }
);

const HouseholdMemberSchema = new Schema<IHouseholdMember>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
    permissions: {
      type: HouseholdMemberPermissionsSchema,
      required: true,
      default: () => ({ canScan: false, canEdit: false, canAddManual: false }),
    },
    joinedAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const HouseholdSchema = new Schema<IHousehold>(
  {
    householdId: { type: String, required: true, unique: true, index: true },
    name: { type: String, default: null, trim: true },
    creatorUserId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    createdAt: { type: Date, default: Date.now, immutable: true },
    members: { type: [HouseholdMemberSchema], default: [] },
  },
  { timestamps: false }
);

HouseholdSchema.index({ "members.userId": 1 });

export const Household: Model<IHousehold> =
  mongoose.models.Household || mongoose.model<IHousehold>("Household", HouseholdSchema);

export default Household;
