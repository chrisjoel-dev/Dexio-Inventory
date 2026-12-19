import crypto from "crypto";
import mongoose, { Document, Model, Schema, Types } from "mongoose";

export type AuthTokenType = "email-verify" | "password-reset" | "household-invite";

export interface IAuthToken extends Document {
  userId: Types.ObjectId;           // ref -> User
  type: AuthTokenType;
  tokenHash: string;                // SHA-256 (hex)
  expiresAt: Date;                  // TTL index deletes doc at/after this time
  createdAt: Date;
  householdId?: Types.ObjectId | null;
  invitedEmail?: string | null;

  // helper to set token from raw value
  setToken(raw: string): void;
  verify(raw: string): boolean;
}

const AuthTokenSchema = new Schema<IAuthToken>(
  {
    userId: { type: Schema.Types.ObjectId, ref: "User", required: true, index: true },
    type: { type: String, enum: ["email-verify", "password-reset", "household-invite"], required: true, index: true },
    tokenHash: { type: String, required: true, select: false },
    expiresAt: { type: Date, required: true },
    createdAt: { type: Date, default: Date.now },
    householdId: { type: Schema.Types.ObjectId, ref: "Household", default: null },
    invitedEmail: { type: String, default: null, trim: true, lowercase: true },
  },
  { timestamps: false }
);

// TTL index: expire exactly at expiresAt (whole doc auto-deletes)
AuthTokenSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

AuthTokenSchema.methods.setToken = function (raw: string) {
  this.tokenHash = crypto.createHash("sha256").update(raw).digest("hex");
};
AuthTokenSchema.methods.verify = function (raw: string) {
  const hash = crypto.createHash("sha256").update(raw).digest("hex");
  return hash === this.tokenHash;
};

// Ensure one active token for auth flows, allow multiple invites per household/email
AuthTokenSchema.index(
  { userId: 1, type: 1 },
  {
    unique: true,
    partialFilterExpression: { type: { $in: ["email-verify", "password-reset"] } },
  }
);
AuthTokenSchema.index(
  { householdId: 1, invitedEmail: 1 },
  { unique: true, sparse: true }
);

export const AuthToken: Model<IAuthToken> =
  mongoose.models.AuthToken || mongoose.model<IAuthToken>("AuthToken", AuthTokenSchema);

export default AuthToken;
