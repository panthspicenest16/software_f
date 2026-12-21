import { Expense } from "../models/Expense.js";

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

function localDateStr(d = new Date()) {
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}-${mm}-${dd}`;
}

export async function listExpenses(req, res) {
  const { start, end } = req.query;
  const query = {};
  if (start || end) {
    let s = (start || end).trim();
    let e = (end || start).trim();
    if (s > e) [s, e] = [e, s];
    query.expenseDate = { $gte: s, $lte: e };
  }

  const expenses = await Expense.find(query)
    .sort({ expenseDate: -1, createdAt: -1 })
    .limit(200)
    .lean();

  res.json({ expenses });
}

export async function createExpense(req, res) {
  const { title, category = "General", amount, paymentMode = "cash", note = "", expenseDate } =
    req.body;

  if (!title?.trim()) {
    return res.status(400).json({ error: "Expense title is required" });
  }

  const parsedAmount = Number(amount);
  if (Number.isNaN(parsedAmount) || parsedAmount <= 0) {
    return res.status(400).json({ error: "Amount must be greater than 0" });
  }

  const mode = paymentMode === "online" ? "online" : "cash";
  const dateStr =
    typeof expenseDate === "string" && /^\d{4}-\d{2}-\d{2}$/.test(expenseDate.trim())
      ? expenseDate.trim()
      : localDateStr();

  const expense = await Expense.create({
    title: title.trim(),
    category: String(category || "General").trim() || "General",
    amount: round2(parsedAmount),
    paymentMode: mode,
    note: String(note || "").trim(),
    expenseDate: dateStr,
  });

  res.status(201).json({ expense });
}

export async function deleteExpense(req, res) {
  const deleted = await Expense.findByIdAndDelete(req.params.id);
  if (!deleted) {
    return res.status(404).json({ error: "Expense not found" });
  }
  res.json({ ok: true });
}
