import mongoose from "mongoose";

const productSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, "Product name is required"],
      trim: true,
    },
    unit: {
      type: String,
      required: [true, "Unit (gm, kg, pcs, etc.) is required"],
      trim: true,
    },
    costPrice: {
      type: Number,
      default: 0,
      min: [0, "Cost price cannot be negative"],
    },
    mrp: {
      type: Number,
      default: 0,
      min: [0, "MRP cannot be negative"],
    },
    sellPrice: {
      type: Number,
      required: [true, "Selling price is required"],
      min: [0, "Selling price cannot be negative"],
    },
    stock: {
      type: Number,
      default: 0,
      min: [0, "Stock cannot be negative"],
    },
    image: {
      type: String,
      default: "",
    },
  },
  { timestamps: true }
);

export const Product = mongoose.model("Product", productSchema);
