import mongoose from "mongoose";
import { Product } from "../models/Product.js";
import { StockHistory } from "../models/StockHistory.js";
import { round2, istDateStr } from "../utils/accounting.js";

export async function listProducts(req, res) {
  const products = await Product.find().sort({ name: 1 }).collation({ locale: "en", strength: 2 });
  res.json({ products });
}

export async function getStockHistory(req, res) {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid product ID" });
  }

  const history = await StockHistory.find({ productId: id })
    .sort({ createdAt: -1 })
    .limit(200)
    .lean();

  res.json({ history });
}

export async function createProduct(req, res) {
  const { name, unit, costPrice = 0, mrp, sellPrice, stock = 0, image = "" } = req.body;
  if (!name?.trim() || !unit?.trim()) {
    return res.status(400).json({ error: "Product name and unit are required" });
  }
  const parsedSell = Number(sellPrice);
  const parsedCost = costPrice === "" || costPrice === null ? 0 : Number(costPrice);
  const parsedMrp = mrp !== undefined && mrp !== "" && mrp !== null ? Number(mrp) : parsedSell;
  const rawStock = stock === "" || stock === null ? 0 : Number(stock);
  const parsedStock = Number.isFinite(rawStock) ? Math.floor(rawStock) : NaN;

  if (
    !Number.isFinite(parsedSell) ||
    !Number.isFinite(parsedCost) ||
    !Number.isFinite(parsedMrp) ||
    !Number.isFinite(parsedStock) ||
    parsedSell < 0 ||
    parsedCost < 0 ||
    parsedMrp < 0 ||
    parsedStock < 0
  ) {
    return res.status(400).json({ error: "Prices and stock must be valid non-negative numbers" });
  }

  const product = await Product.create({
    name: name.trim(),
    unit: unit.trim(),
    costPrice: round2(parsedCost),
    mrp: round2(parsedMrp),
    sellPrice: round2(parsedSell),
    stock: parsedStock,
    image: typeof image === "string" ? image.trim() : "",
  });

  if (parsedStock > 0) {
    await StockHistory.create({
      productId: product._id,
      productName: product.name,
      unit: product.unit,
      change: parsedStock,
      previousStock: 0,
      newStock: parsedStock,
      reason: "Opening Stock",
      date: istDateStr(),
    });
  }

  res.status(201).json({ product });
}

export async function updateProduct(req, res) {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid product ID" });
  }

  const { name, unit, costPrice, mrp, sellPrice, stock, image } = req.body;

  const existing = await Product.findById(id);
  if (!existing) {
    return res.status(404).json({ error: "Product not found" });
  }

  const prevStock = existing.stock;

  if (name !== undefined) {
    if (!String(name).trim()) return res.status(400).json({ error: "Product name cannot be empty" });
    existing.name = String(name).trim();
  }
  if (unit !== undefined) {
    if (!String(unit).trim()) return res.status(400).json({ error: "Unit cannot be empty" });
    existing.unit = String(unit).trim();
  }
  if (costPrice !== undefined) {
    const val = Number(costPrice);
    if (!Number.isFinite(val) || val < 0) return res.status(400).json({ error: "Invalid cost price" });
    existing.costPrice = round2(val);
  }
  if (mrp !== undefined) {
    const val = Number(mrp);
    if (!Number.isFinite(val) || val < 0) return res.status(400).json({ error: "Invalid MRP" });
    existing.mrp = round2(val);
  }
  if (sellPrice !== undefined) {
    const val = Number(sellPrice);
    if (!Number.isFinite(val) || val < 0) return res.status(400).json({ error: "Invalid selling price" });
    existing.sellPrice = round2(val);
  }
  if (stock !== undefined) {
    const raw = Number(stock);
    const val = Number.isFinite(raw) ? Math.floor(raw) : NaN;
    if (!Number.isFinite(val) || val < 0) return res.status(400).json({ error: "Invalid stock" });
    existing.stock = val;
  }
  if (image !== undefined) {
    existing.image = typeof image === "string" ? image.trim() : "";
  }

  await existing.save();

  if (existing.stock !== prevStock) {
    await StockHistory.create({
      productId: existing._id,
      productName: existing.name,
      unit: existing.unit,
      change: existing.stock - prevStock,
      previousStock: prevStock,
      newStock: existing.stock,
      reason: "Manual Edit",
      date: istDateStr(),
    });
  }

  res.json({ product: existing });
}

export async function adjustStock(req, res) {
  const { id } = req.params;
  if (!mongoose.Types.ObjectId.isValid(id)) {
    return res.status(400).json({ error: "Invalid product ID" });
  }

  const rawDelta = Number(req.body.delta);
  const delta = Number.isFinite(rawDelta) ? Math.trunc(rawDelta) : NaN;
  if (!Number.isFinite(delta) || delta === 0) {
    return res.status(400).json({ error: "Valid non-zero stock delta is required" });
  }

  const query = delta < 0 ? { _id: id, stock: { $gte: Math.abs(delta) } } : { _id: id };
  const product = await Product.findOneAndUpdate(query, { $inc: { stock: delta } }, { new: true });

  if (!product) {
    const exists = await Product.exists({ _id: id });
    if (!exists) return res.status(404).json({ error: "Product not found" });
    return res.status(400).json({ error: "Stock cannot go below 0" });
  }

  await StockHistory.create({
    productId: product._id,
    productName: product.name,
    unit: product.unit,
    change: delta,
    previousStock: product.stock - delta,
    newStock: product.stock,
    reason: delta > 0 ? "Stock Added" : "Stock Reduced",
    date: istDateStr(),
  });

  res.json({ product });
}

export async function deleteProduct(req, res) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: "Invalid product ID" });
  }

  const deleted = await Product.findByIdAndDelete(req.params.id);
  if (!deleted) {
    return res.status(404).json({ error: "Product not found" });
  }
  res.json({ ok: true });
}
