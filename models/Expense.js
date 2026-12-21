import mongoose from "mongoose";

const expenseSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: [true, "Expense title is required"],
      trim: true,
    },
    clientId: {
      type: String,
      trim: true,
      default: undefined,
    },
    category: {
      type: String,
      default: "General",
      trim: true,
    },
    amount: {
      type: Number,
      required: [true, "Amount is required"],
      min: [0, "Amount cannot be negative"],
    },
    paymentMode: {
      type: String,
      enum: ["cash", "online"],
      default: "cash",
    },
    note: {
      type: String,
      default: "",
      trim: true,
    },
    expenseDate: {
      type: String,
      required: true,
      index: true,
    },
  },
  { timestamps: true }
);

expenseSchema.index({ clientId: 1 }, { unique: true, sparse: true });

export const Expense = mongoose.model("Expense", expenseSchema);
