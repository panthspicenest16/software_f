import mongoose from "mongoose";
import { Expense } from "../models/Expense.js";
import { round2, istDateStr, isValidDateStr } from "../utils/accounting.js";

function normalizeClientId(raw) {
  return typeof raw === "string" && raw.trim() ? raw.trim() : undefined;
}

export async function listExpenses(req, res) {
  const { start, end } = req.query;
  const query = {};
  if (isValidDateStr(start) || isValidDateStr(end)) {
    let s = isValidDateStr(start) ? start.trim() : end.trim();
    let e = isValidDateStr(end) ? end.trim() : s;
    if (s > e) [s, e] = [e, s];
    query.expenseDate = { $gte: s, $lte: e };
  }

  const parsedLimit = Number(req.query.limit);
  const queryChain = Expense.find(query).sort({ expenseDate: -1, createdAt: -1 });
  if (Number.isFinite(parsedLimit) && parsedLimit > 0) {
    queryChain.limit(Math.floor(parsedLimit));
  }
  const expenses = await queryChain.lean();

  res.json({ expenses });
}

export async function createExpense(req, res) {
  const {
    title,
    category = "General",
    amount,
    paymentMode = "cash",
    note = "",
    expenseDate,
    clientId: rawClientId,
    createdAt: rawCreatedAt,
  } = req.body;

  const clientId = normalizeClientId(rawClientId);
  if (clientId) {
    const existing = await Expense.findOne({ clientId }).lean();
    if (existing) {
      return res.status(200).json({ expense: existing, deduplicated: true });
    }
  }

  if (!title?.trim()) {
    return res.status(400).json({ error: "Expense title is required" });
  }

  const parsedAmount = Number(amount);
  if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
    return res.status(400).json({ error: "Amount must be greater than 0" });
  }

  let parsedCreatedAt = null;
  if (rawCreatedAt !== undefined && rawCreatedAt !== null && rawCreatedAt !== "") {
    parsedCreatedAt = new Date(rawCreatedAt);
    if (Number.isNaN(parsedCreatedAt.getTime())) {
      return res.status(400).json({ error: "Invalid createdAt timestamp" });
    }
  }

  const mode = paymentMode === "online" ? "online" : "cash";
  const dateStr = isValidDateStr(expenseDate)
    ? expenseDate.trim()
    : istDateStr(parsedCreatedAt || new Date());

  const docData = {
    title: title.trim(),
    category: String(category || "General").trim() || "General",
    amount: round2(parsedAmount),
    paymentMode: mode,
    note: String(note || "").trim(),
    expenseDate: dateStr,
  };
  if (clientId) docData.clientId = clientId;
  if (parsedCreatedAt) docData.createdAt = parsedCreatedAt;

  try {
    const expense = await Expense.create(docData);
    res.status(201).json({ expense });
  } catch (err) {
    if (err?.code === 11000 && clientId && err?.keyPattern?.clientId) {
      const existing = await Expense.findOne({ clientId }).lean();
      if (existing) {
        return res.status(200).json({ expense: existing, deduplicated: true });
      }
    }
    throw err;
  }
}

export async function deleteExpense(req, res) {
  if (!mongoose.Types.ObjectId.isValid(req.params.id)) {
    return res.status(400).json({ error: "Invalid expense ID" });
  }

  const deleted = await Expense.findByIdAndDelete(req.params.id);
  if (!deleted) {
    return res.status(404).json({ error: "Expense not found" });
  }
  res.json({ ok: true });
}
