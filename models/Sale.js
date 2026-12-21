import mongoose from "mongoose";

const saleItemSchema = new mongoose.Schema(
  {
    productId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Product",
      default: null,
    },
    productName: { type: String, required: true },
    unit: { type: String, required: true },
    qty: { type: Number, required: true, min: 1 },
    costPrice: { type: Number, default: 0 },
    mrp: { type: Number, default: 0 },
    sellPrice: { type: Number, required: true },
    lineTotal: { type: Number, required: true },
    lineCost: { type: Number, default: 0 },
    mrpDiscount: { type: Number, default: 0 },
  },
  { _id: false }
);

const saleSchema = new mongoose.Schema(
  {
    billNo: {
      type: Number,
      required: true,
      unique: true,
    },
    clientId: {
      type: String,
      trim: true,
      default: undefined,
    },
    paymentMode: {
      type: String,
      enum: ["cash", "online"],
      required: true,
    },
    items: {
      type: [saleItemSchema],
      validate: [(arr) => arr.length > 0, "At least one item is required"],
    },
    subtotal: { type: Number, required: true, min: 0 },
    discountType: {
      type: String,
      enum: ["flat", "percent"],
      default: "flat",
    },
    discountValue: { type: Number, default: 0, min: 0 },
    discountAmount: { type: Number, default: 0, min: 0 },
    mrpDiscountTotal: { type: Number, default: 0, min: 0 },
    total: { type: Number, required: true, min: 0 },
    totalCost: { type: Number, default: 0, min: 0 },
    profit: { type: Number, default: 0 },
  },
  { timestamps: true }
);

saleSchema.index({ createdAt: -1 });
saleSchema.index({ clientId: 1 }, { unique: true, sparse: true });

export const Sale = mongoose.model("Sale", saleSchema);
