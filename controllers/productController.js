import { Product } from "../models/Product.js";

export async function listProducts(req, res) {
  const products = await Product.find().sort({ name: 1 }).collation({ locale: "en", strength: 2 });
  res.json({ products });
}

export async function createProduct(req, res) {
  const { name, unit, costPrice = 0, mrp, sellPrice, stock = 0, image = "" } = req.body;
  if (!name?.trim() || !unit?.trim()) {
    return res.status(400).json({ error: "Product name and unit are required" });
  }
  const parsedSell = Number(sellPrice);
  const parsedCost = Number(costPrice || 0);
  const parsedMrp = mrp !== undefined && mrp !== "" ? Number(mrp) : parsedSell;
  const parsedStock = Math.floor(Number(stock || 0));

  if (
    Number.isNaN(parsedSell) ||
    Number.isNaN(parsedMrp) ||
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
    costPrice: Math.round(parsedCost * 100) / 100,
    mrp: Math.round(parsedMrp * 100) / 100,
    sellPrice: Math.round(parsedSell * 100) / 100,
    stock: parsedStock,
    image: typeof image === "string" ? image.trim() : "",
  });
  res.status(201).json({ product });
}

export async function updateProduct(req, res) {
  const { id } = req.params;
  const { name, unit, costPrice, mrp, sellPrice, stock, image } = req.body;

  const existing = await Product.findById(id);
  if (!existing) {
    return res.status(404).json({ error: "Product not found" });
  }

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
    if (Number.isNaN(val) || val < 0) return res.status(400).json({ error: "Invalid cost price" });
    existing.costPrice = Math.round(val * 100) / 100;
  }
  if (mrp !== undefined) {
    const val = Number(mrp);
    if (Number.isNaN(val) || val < 0) return res.status(400).json({ error: "Invalid MRP" });
    existing.mrp = Math.round(val * 100) / 100;
  }
  if (sellPrice !== undefined) {
    const val = Number(sellPrice);
    if (Number.isNaN(val) || val < 0) return res.status(400).json({ error: "Invalid selling price" });
    existing.sellPrice = Math.round(val * 100) / 100;
  }
  if (stock !== undefined) {
    const val = Math.floor(Number(stock));
    if (Number.isNaN(val) || val < 0) return res.status(400).json({ error: "Invalid stock" });
    existing.stock = val;
  }
  if (image !== undefined) {
    existing.image = typeof image === "string" ? image.trim() : "";
  }

  await existing.save();
  res.json({ product: existing });
}

export async function adjustStock(req, res) {
  const { id } = req.params;
  const delta = Math.trunc(Number(req.body.delta || 0));
  if (Number.isNaN(delta) || delta === 0) {
    return res.status(400).json({ error: "Valid non-zero stock delta is required" });
  }

  const query = delta < 0 ? { _id: id, stock: { $gte: Math.abs(delta) } } : { _id: id };
  const product = await Product.findOneAndUpdate(query, { $inc: { stock: delta } }, { new: true });

  if (!product) {
    const exists = await Product.exists({ _id: id });
    if (!exists) return res.status(404).json({ error: "Product not found" });
    return res.status(400).json({ error: "Stock cannot go below 0" });
  }

  res.json({ product });
}

export async function deleteProduct(req, res) {
  const deleted = await Product.findByIdAndDelete(req.params.id);
  if (!deleted) {
    return res.status(404).json({ error: "Product not found" });
  }
  res.json({ ok: true });
}
