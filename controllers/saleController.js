import mongoose from "mongoose";
import { Product } from "../models/Product.js";
import { Sale } from "../models/Sale.js";
import { Expense } from "../models/Expense.js";
import { StockHistory } from "../models/StockHistory.js";
import {
  istDateStr,
  istDayRange,
  computeLineItem,
  calculateSaleTotals,
  buildReportAggregation,
} from "../utils/accounting.js";

function normalizeClientId(raw) {
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

function parseOptionalCreatedAt(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    throw Object.assign(new Error("Invalid createdAt timestamp"), { statusCode: 400 });
  }
  return parsed;
}

export async function createSale(req, res) {
  const {
    paymentMode,
    items = [],
    discountType = "flat",
    discountValue = 0,
    clientId: rawClientId,
    createdAt: rawCreatedAt,
  } = req.body;

  const clientId = normalizeClientId(rawClientId);
  if (clientId) {
    const existing = await Sale.findOne({ clientId }).lean();
    if (existing) {
      return res.status(200).json({ sale: existing, deduplicated: true });
    }
  }

  if (!["cash", "online"].includes(paymentMode)) {
    return res.status(400).json({ error: "paymentMode must be 'cash' or 'online'" });
  }
  if (!Array.isArray(items) || items.length === 0) {
    return res.status(400).json({ error: "Cart is empty" });
  }

  let parsedCreatedAt = null;
  try {
    parsedCreatedAt = parseOptionalCreatedAt(rawCreatedAt);
  } catch (err) {
    return res.status(err.statusCode || 400).json({ error: err.message });
  }

  // Merge duplicate productIds and validate quantities
  const qtyMap = new Map();
  for (const item of items) {
    const pid = String(item.productId || "").trim();
    const rawQty = Number(item.qty);
    const qty = Number.isFinite(rawQty) ? Math.floor(rawQty) : NaN;
    if (!mongoose.Types.ObjectId.isValid(pid) || !Number.isFinite(qty) || qty <= 0) {
      return res.status(400).json({ error: "Invalid product or quantity in cart" });
    }
    qtyMap.set(pid, (qtyMap.get(pid) || 0) + qty);
  }

  // Atomically deduct stock for each item; rollback if any fails
  const deducted = [];
  const resolvedItems = [];

  try {
    for (const [pid, qty] of qtyMap.entries()) {
      const prod = await Product.findOneAndUpdate(
        { _id: pid, stock: { $gte: qty } },
        { $inc: { stock: -qty } },
        { new: false }
      );
      if (!prod) {
        const current = await Product.findById(pid);
        const msg = current
          ? `Insufficient stock for '${current.name}' (available: ${current.stock})`
          : "One of the products was not found";
        throw Object.assign(new Error(msg), { statusCode: 400 });
      }
      deducted.push({ pid, qty, prevStock: prod.stock });
      resolvedItems.push(computeLineItem(prod, qty));
    }

    const totals = calculateSaleTotals(resolvedItems, discountType, discountValue);

    let sale = null;
    for (let attempt = 0; attempt < 5; attempt++) {
      const lastSale = await Sale.findOne().sort({ billNo: -1 }).select("billNo").lean();
      const billNo = (lastSale?.billNo || 0) + 1;

      const docData = {
        billNo,
        paymentMode,
        items: resolvedItems,
        ...totals,
      };
      if (clientId) docData.clientId = clientId;
      if (parsedCreatedAt) docData.createdAt = parsedCreatedAt;

      try {
        sale = await Sale.create(docData);
        break;
      } catch (createErr) {
        // Concurrent retry of same offline clientId: rollback stock and return existing sale
        if (createErr?.code === 11000 && clientId && createErr?.keyPattern?.clientId) {
          const existing = await Sale.findOne({ clientId }).lean();
          if (existing) {
            for (const d of deducted) {
              await Product.updateOne({ _id: d.pid }, { $inc: { stock: d.qty } });
            }
            return res.status(200).json({ sale: existing, deduplicated: true });
          }
        }
        // billNo collision under concurrency: retry with next billNo
        if (createErr?.code === 11000 && createErr?.keyPattern?.billNo && attempt < 4) {
          continue;
        }
        throw createErr;
      }
    }

    if (sale && resolvedItems.length > 0) {
      const saleDate = istDateStr(sale.createdAt || new Date());
      const prevByPid = new Map(deducted.map((d) => [String(d.pid), d.prevStock]));
      await StockHistory.insertMany(
        resolvedItems.map((item) => {
          const prevStock = prevByPid.get(String(item.productId)) ?? item.qty;
          return {
            productId: item.productId,
            productName: item.productName,
            unit: item.unit,
            change: -item.qty,
            previousStock: prevStock,
            newStock: prevStock - item.qty,
            reason: `Sale #${sale.billNo}`,
            date: saleDate,
          };
        })
      );
    }

    res.status(201).json({ sale });
  } catch (err) {
    // Rollback stock deductions on failure
    for (const d of deducted) {
      await Product.updateOne({ _id: d.pid }, { $inc: { stock: d.qty } });
    }
    res.status(err.statusCode || 500).json({ error: err.message || "Failed to save sale" });
  }
}

export async function getReport(req, res) {
  const { start, end, startDate, endDate } = istDayRange(req.query.start, req.query.end);

  const [sales, expenses] = await Promise.all([
    Sale.find({
      createdAt: { $gte: startDate, $lte: endDate },
    })
      .sort({ createdAt: -1 })
      .lean(),
    Expense.find({
      expenseDate: { $gte: start, $lte: end },
    })
      .sort({ expenseDate: -1, createdAt: -1 })
      .lean(),
  ]);

  const { summary, daily } = buildReportAggregation(sales, expenses);

  res.json({ startDate: start, endDate: end, summary, daily, sales, expenses });
}

export async function deleteSale(req, res) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: "Invalid sale ID" });
  }

  const sale = await Sale.findByIdAndDelete(req.params.id);
  if (!sale) {
    return res.status(404).json({ error: "Sale not found" });
  }

  const todayStr = istDateStr();
  for (const item of sale.items) {
    if (item.productId) {
      const updatedProd = await Product.findByIdAndUpdate(
        item.productId,
        { $inc: { stock: item.qty } },
        { new: true }
      );
      if (updatedProd) {
        await StockHistory.create({
          productId: updatedProd._id,
          productName: updatedProd.name,
          unit: updatedProd.unit,
          change: item.qty,
          previousStock: updatedProd.stock - item.qty,
          newStock: updatedProd.stock,
          reason: `Bill #${sale.billNo} Deleted`,
          date: todayStr,
        });
      }
    }
  }

  res.json({ ok: true });
}
