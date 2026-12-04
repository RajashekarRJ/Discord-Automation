import { Schema, model } from "mongoose";

export const User = model("User", new Schema(
  {
    loginId: { type: String, required: true, unique: true, lowercase: true, trim: true },
    passwordHash: { type: String, required: true },
  },
  { timestamps: true },
));
